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
    // A sign-in whose token cannot be read back is no success (#1492): the next sync would fail.
    if tokens.store.get(host)?.as_deref() != Some(token.as_str()) {
        return Err(format!("the token for {host} was not stored"));
    }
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
mod tests;
