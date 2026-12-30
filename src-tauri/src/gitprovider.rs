//! Sign in to a Git host. `GitProvider` is the seam with two strategies: `GitHubCli` calls `gh`
//! (#353) and is used first; `DeviceFlow` runs the OAuth device flow (#354) where `gh` is missing.
//! The token is stored in the keychain `TokenStore`. It never goes to a log, a settings file, an
//! error text or the webview.
//!
//! Which hosts may receive a token is in `hosts`: `github.com` plus the GitHub Enterprise Server host
//! the user configured.

use crate::command_error::CommandError;
use std::io::{BufRead, BufReader, Write};
use std::process::Stdio;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc;
use std::time::{Duration, Instant};

use tauri::{AppHandle, Emitter, Manager, State};
use tauri_plugin_clipboard_manager::ClipboardExt;
use tauri_plugin_opener::OpenerExt;

pub mod device;
mod hosts;

use device::{DeviceFlow, UreqHttp};
use hosts::clean_host;
pub use hosts::{ConfiguredHosts, Hosts, Tokens};

/// The public GitHub host; always allowed.
pub const GITHUB_HOST: &str = "github.com";
/// The OAuth app of Nixe on github.com. It is public: the device flow has no secret.
pub const GITHUB_CLIENT_ID: &str = "Ov23liTMtxWnxRevPpIj";
/// Event with the one-time code of a running web login (payload: the code as string).
pub const CODE_EVENT: &str = "git-provider-code";

/// The payload of [`CODE_EVENT`]: the one-time code and whether it is on the clipboard (#2198).
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
pub struct CodeShown {
    pub code: String,
    pub copied: bool,
}

/// Puts the code on the clipboard, then shows it. Called before the browser opens, so the user
/// only pastes it there. A failed copy is logged without the code and shows the code as before.
fn offer_code(
    code: &str,
    copy: impl FnOnce(&str) -> Result<(), String>,
    show: &mut dyn FnMut(CodeShown),
) {
    let copied = match copy(code) {
        Ok(()) => true,
        Err(e) => {
            log::warn!("sign-in: the code could not be copied: {e}");
            false
        }
    };
    show(CodeShown {
        code: code.to_owned(),
        copied,
    });
}
/// Error text of a login the user cancelled.
pub const CANCELLED: &str = "cancelled";
/// Error text when `gh` is not installed.
pub const MISSING: &str = "The GitHub CLI (gh) is not installed. Install it from https://cli.github.com and try again, or enter a token.";

const LOGIN_TIMEOUT: Duration = Duration::from_secs(300);

static CANCEL: AtomicBool = AtomicBool::new(false);

/// The configured hosts, as a copy for one operation.
pub fn hosts_of(app: &AppHandle) -> Hosts {
    app.state::<crate::AppState>().git_hosts.current()
}

/// Replaces the hosts besides github.com that may receive a token and the OAuth client id of the
/// Enterprise host (empty when none is set). The next operation uses them; a running one keeps
/// the hosts it started with.
#[tauri::command]
pub fn git_set_hosts(state: State<'_, crate::AppState>, hosts: Vec<String>, client_id: String) {
    state.git_hosts.set(Hosts::new(&hosts, &client_id));
}

/// A way to get a token for one host.
pub trait GitProvider {
    /// The name of the strategy, for the log.
    fn id(&self) -> &str;
    fn host(&self) -> &str;
    fn is_available(&self) -> bool;
    /// The error text when the provider is not available.
    fn unavailable_message(&self) -> String;
    /// Runs the interactive login; `on_code` gets the one-time code to show. `cancel` becomes true
    /// when the user gives up.
    fn login(&self, on_code: &mut dyn FnMut(&str), cancel: &AtomicBool) -> Result<(), String>;
    /// The token of a signed-in host; `None` when signed out.
    fn token(&self) -> Result<Option<String>, String>;
}

/// The calls to `gh`, behind a trait so tests use a fake.
pub trait GhRunner {
    fn available(&self) -> bool;
    /// Stdout of `gh auth token --hostname <host>`; `None` when it failed (signed out).
    fn auth_token(&self, host: &str) -> Option<String>;
    /// `gh auth login --hostname <host> --web --git-protocol https`.
    fn auth_login(
        &self,
        host: &str,
        on_code: &mut dyn FnMut(&str),
        cancel: &AtomicBool,
    ) -> Result<(), String>;
}

/// The real `gh`.
pub struct GhCommand;

/// The one-time code in a line of `gh`: `XXXX-XXXX`.
fn find_code(line: &str) -> Option<String> {
    line.split(|c: char| !(c.is_ascii_alphanumeric() || c == '-'))
        .find(|w| {
            w.len() == 9
                && w.as_bytes()[4] == b'-'
                && w.bytes()
                    .enumerate()
                    .all(|(i, b)| i == 4 || b.is_ascii_alphanumeric())
        })
        .map(str::to_owned)
}

impl GhRunner for GhCommand {
    fn available(&self) -> bool {
        // A mobile app cannot start another program.
        if cfg!(mobile) {
            return false;
        }
        crate::login_path::command("gh")
            .arg("--version")
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status()
            .map(|s| s.success())
            .unwrap_or(false)
    }

    fn auth_token(&self, host: &str) -> Option<String> {
        let out = crate::login_path::command("gh")
            .args(["auth", "token", "--hostname", host])
            .stdin(Stdio::null())
            .stderr(Stdio::null())
            .output()
            .ok()?;
        if !out.status.success() {
            return None;
        }
        let token = String::from_utf8(out.stdout).ok()?.trim().to_owned();
        (!token.is_empty()).then_some(token)
    }

    fn auth_login(
        &self,
        host: &str,
        on_code: &mut dyn FnMut(&str),
        cancel: &AtomicBool,
    ) -> Result<(), String> {
        let mut child = crate::login_path::command("gh")
            .args([
                "auth",
                "login",
                "--hostname",
                host,
                "--web",
                "--git-protocol",
                "https",
            ])
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .map_err(|_| "the GitHub CLI could not be started".to_owned())?;
        let (tx, rx) = mpsc::channel::<String>();
        if let Some(out) = child.stdout.take() {
            let tx = tx.clone();
            std::thread::spawn(move || {
                for line in BufReader::new(out).lines().map_while(Result::ok) {
                    let _ = tx.send(line);
                }
            });
        }
        if let Some(err) = child.stderr.take() {
            let tx = tx.clone();
            std::thread::spawn(move || {
                for line in BufReader::new(err).lines().map_while(Result::ok) {
                    let _ = tx.send(line);
                }
            });
        }
        drop(tx);
        let mut stdin = child.stdin.take();
        let started = Instant::now();
        let mut shown = false;
        let outcome = loop {
            if cancel.load(Ordering::SeqCst) {
                break Err(CANCELLED.to_owned());
            }
            if started.elapsed() > LOGIN_TIMEOUT {
                break Err("the sign-in took too long".to_owned());
            }
            match rx.recv_timeout(Duration::from_millis(100)) {
                Ok(line) => {
                    if !shown {
                        if let Some(code) = find_code(&line) {
                            on_code(&code);
                            shown = true;
                            // `gh` waits for Enter before it opens the browser.
                            if let Some(s) = stdin.as_mut() {
                                let _ = s.write_all(b"\n");
                                let _ = s.flush();
                            }
                        }
                    }
                }
                Err(mpsc::RecvTimeoutError::Timeout) => {}
                Err(mpsc::RecvTimeoutError::Disconnected) => {
                    break match child.wait() {
                        Ok(s) if s.success() => Ok(()),
                        _ => Err("the GitHub CLI sign-in failed".to_owned()),
                    };
                }
            }
            // A browser that `gh` started can keep the pipes open after `gh` is done.
            match child.try_wait() {
                Ok(Some(s)) if s.success() => break Ok(()),
                Ok(Some(_)) => break Err("the GitHub CLI sign-in failed".to_owned()),
                _ => {}
            }
        };
        if outcome.is_err() {
            let _ = child.kill();
        }
        let _ = child.wait();
        // The reader threads end by themselves when the pipes close; never wait for them.
        outcome
    }
}

/// GitHub (or GitHub Enterprise Server) through `gh`.
pub struct GitHubCli<R: GhRunner> {
    host: String,
    runner: R,
}

impl<R: GhRunner> GitHubCli<R> {
    pub fn new(host: &str, runner: R) -> Self {
        Self {
            host: host.to_owned(),
            runner,
        }
    }
}

impl<R: GhRunner> GitProvider for GitHubCli<R> {
    fn id(&self) -> &str {
        "github-cli"
    }

    fn host(&self) -> &str {
        &self.host
    }

    fn is_available(&self) -> bool {
        self.runner.available()
    }

    fn unavailable_message(&self) -> String {
        MISSING.to_owned()
    }

    fn login(&self, on_code: &mut dyn FnMut(&str), cancel: &AtomicBool) -> Result<(), String> {
        self.runner.auth_login(&self.host, on_code, cancel)
    }

    fn token(&self) -> Result<Option<String>, String> {
        Ok(self.runner.auth_token(&self.host))
    }
}

/// What `sign_in` did: the token of an already signed-in provider was copied, or the web login ran.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum SignInOutcome {
    TakenOver,
    LoggedIn,
}

/// Gets the token of the provider (running the web login when signed out) and stores it for
/// the provider's host. Nothing is stored when the login fails or is cancelled.
pub fn sign_in(
    provider: &dyn GitProvider,
    tokens: Tokens<'_>,
    on_code: &mut dyn FnMut(&str),
    cancel: &AtomicBool,
) -> Result<SignInOutcome, String> {
    let host = provider.host();
    log::info!("sign-in: started for {host}");
    let result = sign_in_steps(provider, tokens, on_code, cancel);
    match &result {
        Ok(outcome) => log::info!("sign-in: token stored for {host} ({outcome:?})"),
        Err(e) if e == CANCELLED => log::info!("sign-in: cancelled for {host}"),
        Err(e) => log::warn!("sign-in: failed for {host}: {e}"),
    }
    result
}

fn sign_in_steps(
    provider: &dyn GitProvider,
    tokens: Tokens<'_>,
    on_code: &mut dyn FnMut(&str),
    cancel: &AtomicBool,
) -> Result<SignInOutcome, String> {
    let host = provider.host();
    if !tokens.hosts.allows(host) {
        return Err("this host is not configured".into());
    }
    if !provider.is_available() {
        return Err(provider.unavailable_message());
    }
    let id = provider.id();
    log::info!("sign-in: {id} is used");
    let (token, outcome) = match provider.token()? {
        Some(t) => {
            log::info!("sign-in: token of {id} taken over for {host}");
            (t, SignInOutcome::TakenOver)
        }
        None => {
            log::info!("sign-in: {id} has no token, web login started for {host}");
            provider.login(on_code, cancel)?;
            if cancel.load(Ordering::SeqCst) {
                return Err(CANCELLED.into());
            }
            let token = provider
                .token()?
                .ok_or_else(|| format!("{id} gave no token after the sign-in"))?;
            (token, SignInOutcome::LoggedIn)
        }
    };
    tokens.store.set(host, &token)?;
    Ok(outcome)
}

/// `gh` when it is installed, the device flow otherwise.
fn choose<'a>(gh: &'a dyn GitProvider, device: &'a dyn GitProvider) -> &'a dyn GitProvider {
    if gh.is_available() {
        gh
    } else {
        device
    }
}

/// Whether the app can sign in. Always true: the device flow needs no other program. The demo
/// answers false.
#[tauri::command]
pub fn git_provider_available() -> bool {
    true
}

/// Signs in to `host` through `gh`, or the device flow where `gh` is missing, and stores the token
/// in the keychain. The one-time code of a web login goes to the clipboard and then comes as `CODE_EVENT` ([`CodeShown`]), before the browser opens. Returns `taken-over` (the token of a signed-in `gh` was copied) or `logged-in`. Errors: `cancelled`, or a plain message.
#[tauri::command]
pub async fn git_provider_login(
    app: AppHandle,
    host: String,
) -> Result<SignInOutcome, CommandError> {
    let host = clean_host(&host).ok_or("invalid host")?;
    let hosts = hosts_of(&app);
    CANCEL.store(false, Ordering::SeqCst);
    crate::command_error::blocking(move || {
        let gh = GitHubCli::new(&host, GhCommand);
        let device = DeviceFlow::new(&host, &hosts, UreqHttp, |url: &str| {
            // The code stays on screen, so the user can still open the page by hand.
            if app.opener().open_url(url, None::<&str>).is_err() {
                log::warn!("sign-in: the browser could not be opened");
            }
        });
        let mut emit = |code: &str| {
            let copy = |code: &str| {
                app.clipboard()
                    .write_text(code.to_owned())
                    .map_err(|e| e.to_string())
            };
            offer_code(code, copy, &mut |shown| {
                let _ = app.emit(CODE_EVENT, shown);
            });
        };
        sign_in(
            choose(&gh, &device),
            hosts.platform_tokens(),
            &mut emit,
            &CANCEL,
        )
    })
    .await
}

/// Gives up the running web login.
#[tauri::command]
pub fn git_provider_cancel() {
    CANCEL.store(true, Ordering::SeqCst);
}

#[cfg(test)]
mod tests {
    use super::{offer_code, CodeShown};

    #[test]
    fn the_code_is_copied_before_it_is_shown() {
        let steps = std::cell::RefCell::new(Vec::new());
        offer_code(
            "WXYZ-2198",
            |code| {
                steps.borrow_mut().push(format!("copy {code}"));
                Ok(())
            },
            &mut |shown| steps.borrow_mut().push(format!("show {shown:?}")),
        );
        assert_eq!(
            steps.into_inner(),
            [
                "copy WXYZ-2198".to_owned(),
                format!(
                    "show {:?}",
                    CodeShown {
                        code: "WXYZ-2198".into(),
                        copied: true
                    }
                ),
            ]
        );
    }

    #[test]
    fn a_failed_copy_still_shows_the_code_and_logs_no_code() {
        crate::logging::capture::install();
        let mut shown = None;
        offer_code("QRST-2198", |_| Err("no pasteboard".into()), &mut |s| {
            shown = Some(s)
        });
        assert_eq!(
            shown,
            Some(CodeShown {
                code: "QRST-2198".into(),
                copied: false
            })
        );
        assert!(crate::logging::capture::contains(
            "sign-in: the code could not be copied: no pasteboard"
        ));
        assert!(!crate::logging::capture::contains("QRST-2198"));
    }

    use super::*;
    use crate::credentials::{MemoryStore, TokenStore};
    use std::cell::{Cell, RefCell};

    /// github.com only.
    fn sign_in_with(
        provider: &dyn GitProvider,
        store: &dyn TokenStore,
        on_code: &mut dyn FnMut(&str),
        cancel: &AtomicBool,
    ) -> Result<SignInOutcome, String> {
        let hosts = &Hosts::default();
        sign_in(provider, Tokens { hosts, store }, on_code, cancel)
    }

    struct Fake {
        installed: bool,
        token: RefCell<Option<String>>,
        /// What a login does: set the token, or fail with this text.
        login: Result<&'static str, &'static str>,
        logins: Cell<u32>,
    }

    impl Fake {
        fn new(
            installed: bool,
            token: Option<&str>,
            login: Result<&'static str, &'static str>,
        ) -> Self {
            Self {
                installed,
                token: RefCell::new(token.map(str::to_owned)),
                login,
                logins: Cell::new(0),
            }
        }
    }

    impl GhRunner for &Fake {
        fn available(&self) -> bool {
            self.installed
        }
        fn auth_token(&self, _host: &str) -> Option<String> {
            self.token.borrow().clone()
        }
        fn auth_login(
            &self,
            _host: &str,
            on_code: &mut dyn FnMut(&str),
            _cancel: &AtomicBool,
        ) -> Result<(), String> {
            self.logins.set(self.logins.get() + 1);
            on_code("ABCD-1234");
            match self.login {
                Ok(t) => {
                    *self.token.borrow_mut() = Some(t.to_owned());
                    Ok(())
                }
                Err(e) => Err(e.to_owned()),
            }
        }
    }

    fn run(fake: &Fake, store: &MemoryStore) -> (Result<SignInOutcome, String>, Vec<String>) {
        let provider = GitHubCli::new("github.com", fake);
        let mut codes = Vec::new();
        let result = sign_in_with(
            &provider,
            store,
            &mut |c| codes.push(c.to_owned()),
            &AtomicBool::new(false),
        );
        (result, codes)
    }

    #[test]
    fn a_signed_in_gh_gives_its_token_without_a_login() {
        let fake = Fake::new(true, Some("tok"), Err("unused"));
        let store = MemoryStore::default();
        let (result, codes) = run(&fake, &store);
        assert_eq!(result, Ok(SignInOutcome::TakenOver));
        assert!(codes.is_empty());
        assert_eq!(fake.logins.get(), 0);
        assert_eq!(store.get("github.com").unwrap().as_deref(), Some("tok"));
    }

    #[test]
    fn a_signed_out_gh_runs_the_login_and_shows_the_code() {
        let fake = Fake::new(true, None, Ok("fresh"));
        let store = MemoryStore::default();
        let (result, codes) = run(&fake, &store);
        assert_eq!(result, Ok(SignInOutcome::LoggedIn));
        assert_eq!(codes, vec!["ABCD-1234"]);
        assert_eq!(store.get("github.com").unwrap().as_deref(), Some("fresh"));
    }

    #[test]
    fn the_outcome_is_serialized_as_its_kebab_case_name() {
        assert_eq!(
            serde_json::to_string(&SignInOutcome::TakenOver).unwrap(),
            "\"taken-over\""
        );
        assert_eq!(
            serde_json::to_string(&SignInOutcome::LoggedIn).unwrap(),
            "\"logged-in\""
        );
    }

    #[test]
    fn a_cancelled_login_stores_nothing() {
        let fake = Fake::new(true, None, Err(CANCELLED));
        let store = MemoryStore::default();
        let (result, _) = run(&fake, &store);
        assert_eq!(result, Err("cancelled".to_owned()));
        assert_eq!(store.get("github.com").unwrap(), None);
    }

    #[test]
    fn a_login_that_ends_without_a_token_stores_nothing() {
        struct NoToken;
        impl GhRunner for NoToken {
            fn available(&self) -> bool {
                true
            }
            fn auth_token(&self, _: &str) -> Option<String> {
                None
            }
            fn auth_login(
                &self,
                _: &str,
                _: &mut dyn FnMut(&str),
                _: &AtomicBool,
            ) -> Result<(), String> {
                Ok(())
            }
        }
        let store = MemoryStore::default();
        let provider = GitHubCli::new("github.com", NoToken);
        let result = sign_in_with(&provider, &store, &mut |_| {}, &AtomicBool::new(false));
        assert!(result.is_err());
        assert_eq!(store.get("github.com").unwrap(), None);
    }

    #[test]
    fn a_missing_gh_explains_how_to_install_it() {
        let fake = Fake::new(false, None, Err("unused"));
        let store = MemoryStore::default();
        let (result, _) = run(&fake, &store);
        let message = result.unwrap_err();
        assert!(message.contains("https://cli.github.com"));
        assert_eq!(fake.logins.get(), 0);
        assert_eq!(store.get("github.com").unwrap(), None);
    }

    #[test]
    fn the_sign_in_logs_its_steps_and_never_the_token() {
        crate::logging::capture::install();
        let fake = Fake::new(true, Some("tok-t410-taken"), Err("unused"));
        let store = MemoryStore::default();
        run(&fake, &store).0.unwrap();
        assert!(crate::logging::capture::contains(
            "sign-in: github-cli is used"
        ));
        assert!(crate::logging::capture::contains(
            "token of github-cli taken over"
        ));
        assert!(crate::logging::capture::contains(
            "token stored for github.com"
        ));

        let fake = Fake::new(true, None, Ok("tok-t410-login"));
        run(&fake, &MemoryStore::default()).0.unwrap();
        assert!(crate::logging::capture::contains("web login started"));

        let fake = Fake::new(true, None, Err("the GitHub CLI sign-in failed"));
        run(&fake, &MemoryStore::default()).0.unwrap_err();
        assert!(crate::logging::capture::contains(
            "sign-in: failed for github.com: the GitHub CLI sign-in failed"
        ));

        let cancel = AtomicBool::new(true);
        let fake = Fake::new(true, None, Ok("tok-t410-x"));
        let provider = GitHubCli::new("github.com", &fake);
        sign_in_with(&provider, &MemoryStore::default(), &mut |_| {}, &cancel).unwrap_err();
        assert!(crate::logging::capture::contains("sign-in: cancelled"));

        run(
            &Fake::new(false, None, Err("unused")),
            &MemoryStore::default(),
        )
        .0
        .unwrap_err();
        assert!(crate::logging::capture::contains("sign-in: failed"));

        for secret in ["tok-t410-taken", "tok-t410-login", "tok-t410-x"] {
            assert!(
                !crate::logging::capture::contains(secret),
                "{secret} was logged"
            );
        }
    }

    #[test]
    fn the_token_is_not_in_an_error_text() {
        let fake = Fake::new(true, Some("s3cret"), Err("unused"));
        struct Failing;
        impl TokenStore for Failing {
            fn get(&self, _: &str) -> Result<Option<String>, String> {
                Ok(None)
            }
            fn set(&self, _: &str, _: &str) -> Result<(), String> {
                Err("keychain locked".into())
            }
            fn delete(&self, _: &str) -> Result<(), String> {
                Ok(())
            }
        }
        let provider = GitHubCli::new("github.com", &fake);
        let err =
            sign_in_with(&provider, &Failing, &mut |_| {}, &AtomicBool::new(false)).unwrap_err();
        assert!(!err.contains("s3cret"));
    }

    #[test]
    fn an_unconfigured_host_is_refused_and_a_configured_one_works() {
        let fake = Fake::new(true, Some("tok"), Err("unused"));
        let store = MemoryStore::default();
        let provider = GitHubCli::new("ghe.example.com", &fake);
        let sign_in_to = |hosts: &Hosts| {
            let store = &store;
            let tokens = Tokens { hosts, store };
            sign_in(&provider, tokens, &mut |_| {}, &AtomicBool::new(false))
        };
        assert_eq!(
            sign_in_to(&Hosts::default()),
            Err("this host is not configured".into())
        );
        assert_eq!(store.get("ghe.example.com").unwrap(), None);
        assert_eq!(
            sign_in_to(&Hosts::new(&["GHE.example.com".into()], "")),
            Ok(SignInOutcome::TakenOver)
        );
        assert_eq!(
            store.get("ghe.example.com").unwrap().as_deref(),
            Some("tok")
        );
    }

    #[test]
    fn the_provider_names_itself_and_its_host() {
        let fake = Fake::new(true, None, Err("unused"));
        let provider = GitHubCli::new("github.com", &fake);
        assert_eq!(provider.id(), "github-cli");
        assert_eq!(provider.host(), "github.com");
    }

    #[test]
    fn the_code_is_found_in_the_gh_output() {
        assert_eq!(
            find_code("! First copy your one-time code: 1A2B-3C4D").as_deref(),
            Some("1A2B-3C4D")
        );
        assert_eq!(
            find_code("Press Enter to open github.com in your browser..."),
            None
        );
    }
}
