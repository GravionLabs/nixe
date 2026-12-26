//! Sign in to GitHub with the OAuth device flow (#354). It needs no other program, so it works on
//! iOS and without `gh`. Codes, tokens and client ids never go to a log or an error text.

use std::cell::RefCell;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};

use serde::Deserialize;

use super::{is_allowed_https, GitProvider, CANCELLED};
use crate::credentials::host_of;

/// Prefix of the error of a host without a client id; the host follows.
pub const CLIENT_ID_MISSING: &str = "client-id-missing:";
/// Error text when the code was not entered in time.
pub const EXPIRED: &str = "the sign-in code has expired";
/// Error text when the user refused the access in the browser.
pub const DENIED: &str = "the sign-in was denied";
pub const NETWORK: &str = "network error during the sign-in";
const UNEXPECTED: &str = "the server sent an unexpected answer to the sign-in";

const SCOPE: &str = "repo";
const GRANT_TYPE: &str = "urn:ietf:params:oauth:grant-type:device_code";
/// Seconds between two polls when the server names none (RFC 8628).
const DEFAULT_INTERVAL: u64 = 5;
/// What `slow_down` adds to the interval, in seconds.
const SLOW_DOWN: u64 = 5;
const REQUEST_TIMEOUT: Duration = Duration::from_secs(15);
/// An answer is a small JSON object.
const MAX_BODY: u64 = 64 * 1024;

/// An answer of the server.
pub struct Reply {
    pub status: u16,
    pub body: String,
}

/// The server could not be reached. Holds no text: an error text could repeat the request.
pub struct Unreachable;

/// The HTTP calls and the waiting between them, behind a trait so tests use a fake.
pub trait DeviceHttp {
    /// `POST` of a form that asks for a JSON answer.
    fn post(&self, url: &str, form: &[(&str, &str)]) -> Result<Reply, Unreachable>;
    /// Waits `time`, or less when `cancel` becomes true.
    fn wait(&self, time: Duration, cancel: &AtomicBool);
}

/// The client of the sign-in. It goes through the proxy Git uses for `url`; without one there,
/// `ureq` keeps the one it reads from the environment itself (`ALL_PROXY` too).
fn agent(proxy: Option<&str>) -> ureq::Agent {
    let mut config = ureq::Agent::config_builder()
        .timeout_global(Some(REQUEST_TIMEOUT))
        .http_status_as_error(false)
        .https_only(true)
        .max_redirects(0);
    let named = proxy.and_then(|p| ureq::Proxy::new(p).ok());
    if named.is_some() {
        config = config.proxy(named);
    }
    config.build().into()
}

/// The real HTTP client.
pub struct UreqHttp;

impl DeviceHttp for UreqHttp {
    fn post(&self, url: &str, form: &[(&str, &str)]) -> Result<Reply, Unreachable> {
        // No redirects: only the allowed host may get the device code.
        let agent = agent(crate::gitproxy::detect(None, None, url).as_deref());
        let mut response = agent
            .post(url)
            .header("Accept", "application/json")
            .send_form(form.iter().copied())
            .map_err(|_| Unreachable)?;
        let status = response.status().as_u16();
        let body = response
            .body_mut()
            .with_config()
            .limit(MAX_BODY)
            .read_to_string()
            .map_err(|_| Unreachable)?;
        Ok(Reply { status, body })
    }

    fn wait(&self, time: Duration, cancel: &AtomicBool) {
        let started = Instant::now();
        while started.elapsed() < time && !cancel.load(Ordering::SeqCst) {
            std::thread::sleep(Duration::from_millis(100));
        }
    }
}

/// The answer of `/login/device/code`. No `Debug`: it holds secrets.
#[derive(Deserialize)]
struct DeviceCode {
    device_code: String,
    user_code: String,
    verification_uri: String,
    expires_in: u64,
    interval: Option<u64>,
}

/// The answer of `/login/oauth/access_token`. No `Debug`: it holds the token.
#[derive(Deserialize)]
struct TokenAnswer {
    access_token: Option<String>,
    error: Option<String>,
}

/// GitHub (or GitHub Enterprise Server) through the OAuth device flow.
pub struct DeviceFlow<H: DeviceHttp, O: Fn(&str)> {
    host: String,
    /// `None` for an Enterprise host whose client id is not set.
    client_id: Option<String>,
    http: H,
    /// Opens the page for the code in the browser.
    open: O,
    token: RefCell<Option<String>>,
}

impl<H: DeviceHttp, O: Fn(&str)> DeviceFlow<H, O> {
    pub fn new(host: &str, client_id: Option<String>, http: H, open: O) -> Self {
        Self {
            host: host.to_owned(),
            client_id,
            http,
            open,
            token: RefCell::new(None),
        }
    }

    fn request_code(&self, client_id: &str) -> Result<DeviceCode, String> {
        let url = format!("https://{}/login/device/code", self.host);
        let reply = self
            .http
            .post(&url, &[("client_id", client_id), ("scope", SCOPE)])
            .map_err(|_| NETWORK.to_owned())?;
        if reply.status != 200 {
            return Err(status_error(reply.status));
        }
        let code: DeviceCode =
            serde_json::from_str(&reply.body).map_err(|_| UNEXPECTED.to_owned())?;
        // The page opens in the browser: only a page of the host itself.
        let uri = &code.verification_uri;
        if !is_allowed_https(uri) || host_of(uri).as_deref() != Some(self.host.as_str()) {
            return Err(UNEXPECTED.to_owned());
        }
        Ok(code)
    }

    fn poll(
        &self,
        client_id: &str,
        code: &DeviceCode,
        cancel: &AtomicBool,
    ) -> Result<String, String> {
        let url = format!("https://{}/login/oauth/access_token", self.host);
        let form = [
            ("client_id", client_id),
            ("device_code", code.device_code.as_str()),
            ("grant_type", GRANT_TYPE),
        ];
        let mut interval = code.interval.unwrap_or(DEFAULT_INTERVAL).max(1);
        let mut waited: u64 = 0;
        loop {
            waited = waited.saturating_add(interval);
            if waited > code.expires_in {
                return Err(EXPIRED.to_owned());
            }
            self.http.wait(Duration::from_secs(interval), cancel);
            if cancel.load(Ordering::SeqCst) {
                return Err(CANCELLED.to_owned());
            }
            // iOS cuts the connections of an app in the background, which Nixe is while the user
            // enters the code: a poll that does not get through is tried again.
            let Ok(reply) = self.http.post(&url, &form) else {
                log::info!("sign-in: a poll did not reach {}", self.host);
                continue;
            };
            // A pending login is an `error` in the body, with status 200 or 400.
            let Ok(answer) = serde_json::from_str::<TokenAnswer>(&reply.body) else {
                return Err(if reply.status == 200 {
                    UNEXPECTED.to_owned()
                } else {
                    status_error(reply.status)
                });
            };
            match answer.error.as_deref() {
                Some("authorization_pending") => {}
                Some("slow_down") => interval = interval.saturating_add(SLOW_DOWN),
                Some("expired_token") => return Err(EXPIRED.to_owned()),
                Some("access_denied") => return Err(DENIED.to_owned()),
                Some(_) => return Err("the server refused the sign-in".to_owned()),
                None if reply.status != 200 => return Err(status_error(reply.status)),
                None => {
                    return answer
                        .access_token
                        .filter(|t| !t.is_empty())
                        .ok_or_else(|| UNEXPECTED.to_owned())
                }
            }
        }
    }
}

fn status_error(status: u16) -> String {
    format!("the server answered the sign-in with status {status}")
}

impl<H: DeviceHttp, O: Fn(&str)> GitProvider for DeviceFlow<H, O> {
    fn id(&self) -> &str {
        "device-flow"
    }

    fn host(&self) -> &str {
        &self.host
    }

    fn is_available(&self) -> bool {
        self.client_id.is_some()
    }

    fn unavailable_message(&self) -> String {
        format!("{CLIENT_ID_MISSING}{}", self.host)
    }

    fn login(&self, on_code: &mut dyn FnMut(&str), cancel: &AtomicBool) -> Result<(), String> {
        let client_id = self
            .client_id
            .as_deref()
            .ok_or_else(|| self.unavailable_message())?;
        let code = self.request_code(client_id)?;
        if cancel.load(Ordering::SeqCst) {
            return Err(CANCELLED.to_owned());
        }
        on_code(&code.user_code);
        (self.open)(&code.verification_uri);
        let token = self.poll(client_id, &code, cancel)?;
        *self.token.borrow_mut() = Some(token);
        Ok(())
    }

    /// The token `login` got; there is none to take over before it.
    fn token(&self) -> Result<Option<String>, String> {
        Ok(self.token.borrow().clone())
    }
}

#[cfg(test)]
mod tests {
    use super::super::{
        choose, client_id_for, set_client_id, set_extra_hosts, sign_in, SignInOutcome,
        GITHUB_CLIENT_ID, HOSTS_LOCK,
    };
    use super::*;
    use crate::credentials::{MemoryStore, TokenStore};
    use std::collections::VecDeque;

    #[test]
    fn the_sign_in_goes_through_the_proxy_of_git() {
        use std::io::{BufRead as _, BufReader};

        let proxy = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}", proxy.local_addr().unwrap());
        let thread = std::thread::spawn(move || {
            let (stream, _) = proxy.accept().unwrap();
            let mut line = String::new();
            BufReader::new(stream).read_line(&mut line).unwrap();
            line
        });

        let sent = agent(Some(&url)).get("https://nixe.invalid/").call();

        assert!(sent.is_err());
        let line = thread.join().unwrap();
        assert!(line.starts_with("CONNECT nixe.invalid:443 "), "{line}");
    }

    const CODE: &str = r#"{"device_code":"dev-t354","user_code":"WXYZ-0354","verification_uri":"https://github.com/login/device","expires_in":900,"interval":5}"#;
    const PENDING: &str = r#"{"error":"authorization_pending"}"#;
    const SLOW: &str = r#"{"error":"slow_down","interval":10}"#;
    const SUCCESS: &str = r#"{"access_token":"tok-t354","token_type":"bearer","scope":"repo"}"#;

    type Form = Vec<(String, String)>;

    /// Answers the calls in order; `None` is a server that is not reached.
    struct FakeHttp {
        replies: RefCell<VecDeque<Option<(u16, String)>>>,
        calls: RefCell<Vec<(String, Form)>>,
        waits: RefCell<Vec<u64>>,
        /// Cancels during the wait with this number (from 1).
        cancel_at: Option<usize>,
    }

    impl FakeHttp {
        fn new(replies: &[Option<(u16, &str)>]) -> Self {
            Self {
                replies: RefCell::new(
                    replies
                        .iter()
                        .map(|r| r.map(|(s, b)| (s, b.to_owned())))
                        .collect(),
                ),
                calls: RefCell::default(),
                waits: RefCell::default(),
                cancel_at: None,
            }
        }

        /// Status 200 for every body.
        fn ok(bodies: &[&str]) -> Self {
            Self::new(&bodies.iter().map(|b| Some((200, *b))).collect::<Vec<_>>())
        }
    }

    impl DeviceHttp for &FakeHttp {
        fn post(&self, url: &str, form: &[(&str, &str)]) -> Result<Reply, Unreachable> {
            let form = form
                .iter()
                .map(|(k, v)| ((*k).to_owned(), (*v).to_owned()))
                .collect();
            self.calls.borrow_mut().push((url.to_owned(), form));
            let reply = self.replies.borrow_mut().pop_front();
            match reply.expect("an unexpected call") {
                Some((status, body)) => Ok(Reply { status, body }),
                None => Err(Unreachable),
            }
        }

        fn wait(&self, time: Duration, cancel: &AtomicBool) {
            self.waits.borrow_mut().push(time.as_secs());
            if self.cancel_at == Some(self.waits.borrow().len()) {
                cancel.store(true, Ordering::SeqCst);
            }
        }
    }

    struct Run {
        result: Result<SignInOutcome, String>,
        stored: Option<String>,
        codes: Vec<String>,
        opened: Vec<String>,
    }

    fn run_on(host: &str, client_id: Option<&str>, http: &FakeHttp) -> Run {
        let opened = RefCell::new(Vec::new());
        let mut codes = Vec::new();
        let store = MemoryStore::default();
        let provider = DeviceFlow::new(host, client_id.map(str::to_owned), http, |u: &str| {
            opened.borrow_mut().push(u.to_owned())
        });
        let result = sign_in(
            &provider,
            &store,
            &mut |c| codes.push(c.to_owned()),
            &AtomicBool::new(false),
        );
        drop(provider);
        Run {
            result,
            stored: store.get(host).unwrap(),
            codes,
            opened: opened.into_inner(),
        }
    }

    fn run(http: &FakeHttp) -> Run {
        run_on("github.com", Some("client-t354"), http)
    }

    fn assert_fails(http: &FakeHttp, message: &str) {
        let r = run(http);
        assert_eq!(r.result, Err(message.to_owned()));
        assert_eq!(r.stored, None);
    }

    fn pair(k: &str, v: &str) -> (String, String) {
        (k.to_owned(), v.to_owned())
    }

    #[test]
    fn a_login_shows_the_code_opens_the_page_and_stores_the_token() {
        let http = FakeHttp::ok(&[CODE, PENDING, SUCCESS]);
        let r = run(&http);
        assert_eq!(r.result, Ok(SignInOutcome::LoggedIn));
        assert_eq!(r.stored.as_deref(), Some("tok-t354"));
        assert_eq!(r.codes, ["WXYZ-0354"]);
        assert_eq!(r.opened, ["https://github.com/login/device"]);
        assert_eq!(*http.waits.borrow(), [5, 5]);
        let calls = http.calls.borrow();
        assert_eq!(calls[0].0, "https://github.com/login/device/code");
        assert_eq!(
            calls[0].1,
            [pair("client_id", "client-t354"), pair("scope", "repo")]
        );
        assert_eq!(calls[1].0, "https://github.com/login/oauth/access_token");
        assert_eq!(
            calls[1].1,
            [
                pair("client_id", "client-t354"),
                pair("device_code", "dev-t354"),
                pair("grant_type", "urn:ietf:params:oauth:grant-type:device_code"),
            ]
        );
    }

    #[test]
    fn slow_down_adds_five_seconds_each_time() {
        let http = FakeHttp::ok(&[CODE, SLOW, PENDING, SLOW, SUCCESS]);
        assert!(run(&http).result.is_ok());
        assert_eq!(*http.waits.borrow(), [5, 10, 10, 15]);
    }

    #[test]
    fn a_pending_answer_with_status_400_goes_on() {
        let http = FakeHttp::new(&[
            Some((200, CODE)),
            Some((400, PENDING)),
            Some((200, SUCCESS)),
        ]);
        assert!(run(&http).result.is_ok());
    }

    #[test]
    fn an_expired_code_and_a_denied_access_store_nothing() {
        let expired = r#"{"error":"expired_token"}"#;
        assert_fails(&FakeHttp::ok(&[CODE, expired]), EXPIRED);
        let denied = r#"{"error":"access_denied"}"#;
        assert_fails(&FakeHttp::ok(&[CODE, denied]), DENIED);
    }

    #[test]
    fn polling_ends_when_the_code_has_expired() {
        let short = CODE.replace("900", "12");
        let http = FakeHttp::ok(&[&short, PENDING, PENDING]);
        assert_fails(&http, EXPIRED);
        assert_eq!(*http.waits.borrow(), [5, 5]);
    }

    #[test]
    fn a_cancel_ends_the_polling_and_stores_nothing() {
        let mut http = FakeHttp::ok(&[CODE, PENDING]);
        http.cancel_at = Some(2);
        assert_fails(&http, CANCELLED);
        assert_eq!(http.calls.borrow().len(), 2);
    }

    #[test]
    fn an_http_error_ends_the_login() {
        assert_fails(&FakeHttp::new(&[None]), NETWORK);
        assert_fails(&FakeHttp::new(&[Some((404, "{}"))]), &status_error(404));
        for body in ["<html>", "{}"] {
            let http = FakeHttp::new(&[Some((200, CODE)), Some((500, body))]);
            assert_fails(&http, &status_error(500));
        }
        assert_fails(&FakeHttp::ok(&["<html>"]), UNEXPECTED);
        assert_fails(&FakeHttp::ok(&[CODE, "<html>"]), UNEXPECTED);
        assert_fails(&FakeHttp::ok(&[CODE, r#"{"access_token":""}"#]), UNEXPECTED);
        assert_fails(
            &FakeHttp::ok(&[CODE, r#"{"error":"device_flow_disabled"}"#]),
            "the server refused the sign-in",
        );
    }

    #[test]
    fn a_poll_that_does_not_reach_the_server_is_tried_again() {
        let http = FakeHttp::new(&[Some((200, CODE)), None, Some((200, SUCCESS))]);
        assert_eq!(run(&http).stored.as_deref(), Some("tok-t354"));
    }

    #[test]
    fn a_page_of_another_host_is_never_opened() {
        for uri in [
            "https://evil.example.com/login/device",
            "http://github.com/login/device",
            "file:///etc/passwd",
        ] {
            let http = FakeHttp::ok(&[&CODE.replace("https://github.com/login/device", uri)]);
            let r = run(&http);
            assert_eq!(r.result, Err(UNEXPECTED.to_owned()), "{uri}");
            assert!(r.opened.is_empty() && r.codes.is_empty(), "{uri}");
        }
    }

    #[test]
    fn a_host_that_is_not_configured_is_never_called() {
        let _guard = HOSTS_LOCK.lock().unwrap_or_else(|e| e.into_inner());
        set_extra_hosts(&[]);
        let http = FakeHttp::ok(&[]);
        let r = run_on("ghe.example.com", Some("client"), &http);
        assert!(r.result.is_err());
        assert!(http.calls.borrow().is_empty());
    }

    #[test]
    fn an_enterprise_host_uses_its_own_client_id() {
        let _guard = HOSTS_LOCK.lock().unwrap_or_else(|e| e.into_inner());
        set_extra_hosts(&["ghe.example.com".into()]);
        set_client_id(" ");
        assert_eq!(client_id_for("github.com").unwrap(), GITHUB_CLIENT_ID);
        assert_eq!(client_id_for("ghe.example.com"), None);
        let http = FakeHttp::ok(&[]);
        let r = run_on("ghe.example.com", None, &http);
        assert_eq!(r.result, Err("client-id-missing:ghe.example.com".into()));
        assert!(http.calls.borrow().is_empty());

        set_client_id(" ghe-client-t354 ");
        assert_eq!(client_id_for("github.com").unwrap(), GITHUB_CLIENT_ID);
        let id = client_id_for("ghe.example.com");
        assert_eq!(id.as_deref(), Some("ghe-client-t354"));
        let code = CODE.replace("github.com", "ghe.example.com");
        let http = FakeHttp::ok(&[&code, SUCCESS]);
        let r = run_on("ghe.example.com", id.as_deref(), &http);
        assert_eq!(r.stored.as_deref(), Some("tok-t354"));
        assert!(http
            .calls
            .borrow()
            .iter()
            .all(|(url, _)| url.starts_with("https://ghe.example.com/")));
        set_client_id("");
        set_extra_hosts(&[]);
    }

    #[test]
    fn gh_is_used_first_and_the_device_flow_without_it() {
        struct Gh(bool);
        impl GitProvider for Gh {
            fn id(&self) -> &str {
                "gh"
            }
            fn host(&self) -> &str {
                "github.com"
            }
            fn is_available(&self) -> bool {
                self.0
            }
            fn unavailable_message(&self) -> String {
                String::new()
            }
            fn login(&self, _: &mut dyn FnMut(&str), _: &AtomicBool) -> Result<(), String> {
                Ok(())
            }
            fn token(&self) -> Result<Option<String>, String> {
                Ok(None)
            }
        }
        let http = FakeHttp::ok(&[]);
        let device = DeviceFlow::new("github.com", None, &http, |_: &str| {});
        assert_eq!(choose(&Gh(true), &device).id(), "gh");
        assert_eq!(choose(&Gh(false), &device).id(), "device-flow");
    }

    #[test]
    fn the_log_holds_no_code_token_or_client_id() {
        crate::logging::capture::install();
        assert!(run(&FakeHttp::ok(&[CODE, SUCCESS])).result.is_ok());
        run(&FakeHttp::new(&[
            Some((200, CODE)),
            None,
            Some((500, SUCCESS)),
        ]))
        .result
        .unwrap_err();
        assert!(crate::logging::capture::contains("sign-in: device-flow"));
        for secret in ["tok-t354", "dev-t354", "WXYZ-0354", "client-t354"] {
            assert!(
                !crate::logging::capture::contains(secret),
                "{secret} was logged"
            );
        }
    }
}
