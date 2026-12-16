//! The token store of Android (#1489, ADR 0022): the Kotlin class `TokenStorePlugin` in
//! `gen/android` encrypts the tokens with a key of the Android Keystore. This side maps its
//! answers to [`TokenStore`]; the mapping is compiled for the host tests too.
//!
//! No text of the plugin, of Tauri or of serde goes into an error or the log: any of them could
//! quote a request or an answer, and both carry the token.

use std::time::Duration;

use serde_json::{json, Value};

use super::{TokenStore, KEYCHAIN_SERVICE};

/// How long a call to the plugin may take. The Keystore answers in milliseconds; this only keeps
/// a hung call from blocking a sync for ever.
const TIMEOUT: Duration = Duration::from_secs(15);

#[derive(Debug, PartialEq)]
pub enum CallError {
    Unavailable,
    Timeout,
    Failed,
}

/// One call to the Kotlin plugin.
pub trait Bridge {
    fn call(&self, command: &'static str, args: Value) -> Result<Value, CallError>;
}

pub struct AndroidStore<B>(pub B);

fn text(error: CallError, action: &str) -> String {
    match error {
        CallError::Unavailable => "the Android token store is not available".into(),
        CallError::Timeout => "the Android token store did not answer in time".into(),
        CallError::Failed => format!("the Android token store could not {action} the token"),
    }
}

impl<B: Bridge> TokenStore for AndroidStore<B> {
    fn get(&self, host: &str) -> Result<Option<String>, String> {
        let answer = self
            .0
            .call("get", json!({ "service": KEYCHAIN_SERVICE, "host": host }))
            .map_err(|e| text(e, "read"))?;
        match answer.get("status").and_then(Value::as_str) {
            Some("found") => match answer.get("token").and_then(Value::as_str) {
                Some(token) if !token.is_empty() => Ok(Some(token.to_owned())),
                _ => Err(text(CallError::Failed, "read")),
            },
            Some("notFound") => Ok(None),
            Some("unreadable") => {
                log::warn!("token of {host} cannot be decrypted, a new one is needed");
                Ok(None)
            }
            _ => Err(text(CallError::Failed, "read")),
        }
    }

    fn set(&self, host: &str, token: &str) -> Result<(), String> {
        self.0
            .call(
                "set",
                json!({ "service": KEYCHAIN_SERVICE, "host": host, "token": token }),
            )
            .map(drop)
            .map_err(|e| text(e, "store"))
    }

    fn delete(&self, host: &str) -> Result<(), String> {
        self.0
            .call(
                "delete",
                json!({ "service": KEYCHAIN_SERVICE, "host": host }),
            )
            .map(drop)
            .map_err(|e| text(e, "delete"))
    }
}

/// Waits `timeout` for `call`, which runs on a thread of its own: Tauri's call to a mobile plugin
/// has no timeout. A call that answers later is dropped; the plugin runs its calls one after the
/// other, so it cannot overtake a newer one.
fn within<T: Send + 'static>(
    timeout: Duration,
    call: impl FnOnce() -> Result<T, CallError> + Send + 'static,
) -> Result<T, CallError> {
    let (tx, rx) = std::sync::mpsc::channel();
    std::thread::spawn(move || {
        let _ = tx.send(call());
    });
    match rx.recv_timeout(timeout) {
        Ok(result) => result,
        Err(std::sync::mpsc::RecvTimeoutError::Timeout) => Err(CallError::Timeout),
        Err(std::sync::mpsc::RecvTimeoutError::Disconnected) => Err(CallError::Failed),
    }
}

#[cfg(target_os = "android")]
pub use plugin::{init, PluginBridge};

#[cfg(target_os = "android")]
mod plugin {
    use std::sync::OnceLock;

    use serde_json::Value;
    use tauri::plugin::{Builder, PluginHandle, TauriPlugin};

    use super::{within, Bridge, CallError, TIMEOUT};

    static HANDLE: OnceLock<PluginHandle<tauri::Wry>> = OnceLock::new();

    /// The app-internal plugin of the token store.
    pub fn init() -> TauriPlugin<tauri::Wry> {
        Builder::new("token-store")
            // Tauri forwards a plugin command of the webview that no Rust handler takes to the
            // mobile plugin. This handler takes all of them, so the webview reaches none.
            .invoke_handler(|invoke| {
                invoke
                    .resolver
                    .reject("the token store has no commands for the webview");
                true
            })
            .setup(|_app, api| {
                match api.register_android_plugin("dev.nixe.app", "TokenStorePlugin") {
                    Ok(handle) => {
                        let _ = HANDLE.set(handle);
                    }
                    // The app still opens vaults; only the token store reports an error.
                    Err(_) => log::warn!("token store plugin not registered"),
                }
                Ok(())
            })
            .build()
    }

    pub struct PluginBridge;

    impl Bridge for PluginBridge {
        fn call(&self, command: &'static str, args: Value) -> Result<Value, CallError> {
            let handle = HANDLE.get().ok_or(CallError::Unavailable)?.clone();
            within(TIMEOUT, move || {
                handle
                    .run_mobile_plugin::<Value>(command, args)
                    .map_err(|_| CallError::Failed)
            })
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Mutex;

    struct Fake {
        answer: Mutex<Option<Result<Value, CallError>>>,
        calls: Mutex<Vec<(&'static str, Value)>>,
    }

    impl Bridge for Fake {
        fn call(&self, command: &'static str, args: Value) -> Result<Value, CallError> {
            self.calls.lock().unwrap().push((command, args));
            self.answer.lock().unwrap().take().unwrap()
        }
    }

    fn store(answer: Result<Value, CallError>) -> AndroidStore<Fake> {
        AndroidStore(Fake {
            answer: Mutex::new(Some(answer)),
            calls: Mutex::default(),
        })
    }

    #[test]
    fn a_found_token_is_returned() {
        let s = store(Ok(json!({ "status": "found", "token": "t1" })));
        assert_eq!(s.get("github.com").unwrap().as_deref(), Some("t1"));
    }

    #[test]
    fn a_missing_token_is_none() {
        let s = store(Ok(json!({ "status": "notFound" })));
        assert_eq!(s.get("github.com").unwrap(), None);
    }

    #[test]
    fn an_unreadable_token_is_none_and_logged() {
        use crate::logging::capture;
        capture::install();
        let s = store(Ok(
            json!({ "status": "unreadable", "token": "ghp_t1489leak" }),
        ));
        assert_eq!(s.get("restored.example.com").unwrap(), None);
        assert!(capture::contains(
            "token of restored.example.com cannot be decrypted"
        ));
        assert!(!capture::contains("ghp_t1489leak"));
    }

    #[test]
    fn an_answer_of_another_shape_is_an_error_without_the_token() {
        for answer in [
            json!(null),
            json!({}),
            json!({ "status": "found" }),
            json!({ "status": "found", "token": "" }),
            json!({ "status": "ghp_t1489status" }),
            json!({ "token": "ghp_t1489token" }),
            json!("ghp_t1489raw"),
        ] {
            let e = store(Ok(answer)).get("github.com").unwrap_err();
            assert_eq!(e, "the Android token store could not read the token");
        }
    }

    #[test]
    fn failures_map_to_fixed_texts() {
        let e = store(Err(CallError::Failed)).get("h").unwrap_err();
        assert_eq!(e, "the Android token store could not read the token");
        let e = store(Err(CallError::Failed))
            .set("h", "ghp_t1489set")
            .unwrap_err();
        assert_eq!(e, "the Android token store could not store the token");
        let e = store(Err(CallError::Failed)).delete("h").unwrap_err();
        assert_eq!(e, "the Android token store could not delete the token");
        let e = store(Err(CallError::Unavailable))
            .set("h", "ghp_t1489set")
            .unwrap_err();
        assert_eq!(e, "the Android token store is not available");
        let e = store(Err(CallError::Timeout)).get("h").unwrap_err();
        assert_eq!(e, "the Android token store did not answer in time");
    }

    #[test]
    fn deleting_a_missing_token_succeeds() {
        // The plugin resolves a delete without an entry, with no payload.
        store(Ok(Value::Null)).delete("github.com").unwrap();
    }

    #[test]
    fn the_requests_name_service_and_host() {
        let s = store(Ok(json!({ "status": "notFound" })));
        s.get("github.com").unwrap();
        assert_eq!(
            *s.0.calls.lock().unwrap(),
            [(
                "get",
                json!({ "service": "dev.nixe.app.git", "host": "github.com" })
            )]
        );
        let s = store(Ok(Value::Null));
        s.set("ghe.example.com:8443", "t1").unwrap();
        assert_eq!(
            *s.0.calls.lock().unwrap(),
            [(
                "set",
                json!({ "service": "dev.nixe.app.git", "host": "ghe.example.com:8443", "token": "t1" })
            )]
        );
        let s = store(Ok(Value::Null));
        s.delete("gitlab.com").unwrap();
        assert_eq!(
            *s.0.calls.lock().unwrap(),
            [(
                "delete",
                json!({ "service": "dev.nixe.app.git", "host": "gitlab.com" })
            )]
        );
    }

    #[test]
    fn a_call_that_does_not_answer_times_out() {
        let (release, wait) = std::sync::mpsc::channel::<()>();
        let result = within(Duration::from_millis(20), move || {
            let _ = wait.recv();
            Ok(())
        });
        assert_eq!(result, Err(CallError::Timeout));
        drop(release);
    }

    #[test]
    fn a_call_that_answers_is_passed_on() {
        assert_eq!(within(TIMEOUT, || Ok(7)), Ok(7));
        assert_eq!(
            within::<()>(TIMEOUT, || Err(CallError::Failed)),
            Err(CallError::Failed)
        );
    }
}
