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

    // The message names no token: CodeQL counts a printed token as logged.
    for (index, secret) in ["tok-t410-taken", "tok-t410-login", "tok-t410-x"]
        .iter()
        .enumerate()
    {
        assert!(
            !crate::logging::capture::contains(secret),
            "test token {index} was logged"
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
    let err = sign_in_with(&provider, &Failing, &mut |_| {}, &AtomicBool::new(false)).unwrap_err();
    assert!(!err.contains("s3cret"));
}

/// #1492: a store that accepts the token but keeps none (the item went to no readable place)
/// makes the sign-in fail, so the app never shows success for a token it cannot use.
#[test]
fn a_token_that_cannot_be_read_back_is_no_success() {
    let fake = Fake::new(true, Some("s3cret"), Err("unused"));
    struct Lost;
    impl TokenStore for Lost {
        fn get(&self, _: &str) -> Result<Option<String>, String> {
            Ok(None)
        }
        fn set(&self, _: &str, _: &str) -> Result<(), String> {
            Ok(())
        }
        fn delete(&self, _: &str) -> Result<(), String> {
            Ok(())
        }
    }
    let provider = GitHubCli::new("github.com", &fake);
    let err = sign_in_with(&provider, &Lost, &mut |_| {}, &AtomicBool::new(false)).unwrap_err();
    assert_eq!(err, "the token for github.com was not stored");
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
