//! The global options of libgit2. It has only `unsafe` setters for them, so this module carries
//! the exception (`lib.rs`); every setter is called before anything else uses libgit2.

use std::time::Duration;

/// How long a remote operation may take to connect.
const CONNECT_TIMEOUT: Duration = Duration::from_secs(15);
/// How long a connection may stay without data. Not a limit of the whole transfer: a slow one that
/// still makes progress goes on.
const STALL_TIMEOUT: Duration = Duration::from_secs(60);

/// Ends a remote operation on a server that stays silent; libgit2 waits for ever by default
/// (#1829). The limits are global to the process: call this once at the start, before any thread
/// uses libgit2. On Windows libgit2 goes through WinHTTP, which does not read the stall limit
/// (`docs/vault-git.md`).
pub fn set_network_timeouts() {
    apply_network_timeouts(CONNECT_TIMEOUT, STALL_TIMEOUT);
}

pub(crate) fn apply_network_timeouts(connect: Duration, stall: Duration) {
    let millis = |d: Duration| i32::try_from(d.as_millis()).unwrap_or(i32::MAX);
    // SAFETY: writes two integers of libgit2. The app and the command line call this before they
    // start a thread; the tests call it once, before their first connection.
    let set = unsafe {
        git2::opts::set_server_connect_timeout_in_milliseconds(millis(connect))
            .and_then(|()| git2::opts::set_server_timeout_in_milliseconds(millis(stall)))
    };
    if let Err(e) = set {
        log::warn!("network timeouts not accepted by libgit2: {e}");
    }
}

/// Points libgit2 at the system certificates of Android; a failure is logged and Git goes on.
#[cfg(target_os = "android")]
pub fn trust_system_certificates(app: &tauri::AppHandle) {
    use tauri::Manager;

    let Some(bundle) = crate::android_tls::system_bundle(app.path().app_data_dir()) else {
        return;
    };
    // SAFETY: only `setup` calls this, before any Git call, so nothing uses libgit2 yet.
    if let Err(e) = unsafe { git2::opts::set_ssl_cert_file(&bundle) } {
        log::warn!("certificate bundle not accepted by libgit2: {e}");
    }
}
