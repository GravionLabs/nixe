//! Takes the share queue into the open vault of the running mobile app (#945, #1537) and tells the
//! frontend what became of it.

use tauri::{AppHandle, Emitter, Manager, RunEvent};

use crate::{path_to_string, queue_file, AppState};

/// Shared entries wait for a vault (payload: how many).
const SHARE_PENDING_EVENT: &str = "share-queue-pending";
/// Shared entries were saved into the vault (payload: how many).
const SHARE_SAVED_EVENT: &str = "share-queue-saved";

/// The app for [`share_queued`], kept from the first event of the run loop on (#1629).
#[cfg(target_os = "android")]
static APP: std::sync::OnceLock<AppHandle> = std::sync::OnceLock::new();

/// `ShareTarget.shareQueued()` of `ShareTarget.kt` (package `dev.nixe.app`), exported by the JNI
/// macro of tao as Tauri exports its own: the crate has no unsafe code of its own for it.
#[cfg(target_os = "android")]
mod jni {
    use super::share_queued as shareQueued;
    use tauri::wry::prelude::{android_fn, JClass, JNIEnv};

    android_fn!(dev_nixe, app, ShareTarget, shareQueued, []);
}

/// Called on the writer thread of `ShareTarget.kt` when a share is in the queue: Android writes it
/// off the main thread (#1629), so it may come after the read on resume. A call before the run
/// loop is dropped: the core has not read the queue yet then, and its first read finds the share.
/// A panic must not cross into the JVM.
#[cfg(target_os = "android")]
fn share_queued(_env: tauri::wry::prelude::JNIEnv, _class: tauri::wry::prelude::JClass) {
    if let Some(app) = APP.get() {
        let read =
            std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| clip_shared_links(app)));
        if read.is_err() {
            log::warn!("share queue not read after a share");
        }
    }
}

/// Back in the foreground: the links shared meanwhile go into the open vault (#945). Called with
/// every event of the run loop; on Android it also keeps the app for [`share_queued`].
pub fn clip_on_resume(app: &AppHandle, event: &RunEvent) {
    #[cfg(target_os = "android")]
    APP.get_or_init(|| app.clone());
    let resumed = match event {
        RunEvent::Resumed => true,
        // Android reports the return of the activity as an event of its window only (#1536).
        #[cfg(target_os = "android")]
        RunEvent::WindowEvent {
            event: tauri::WindowEvent::Resumed,
            ..
        } => true,
        _ => false,
    };
    if resumed {
        clip_shared_links(app);
    }
}

/// Saves the share queue into the open vault in the background, reports how many entries were
/// saved and opens the last link or text note, new or saved before. Without an open vault the
/// queue waits and the frontend hears how many entries do.
pub fn clip_shared_links(app: &AppHandle) {
    let Some(queue) = super::queue_dir(app) else {
        return;
    };
    let Some(root) = app.state::<AppState>().vault_root.lock().unwrap().clone() else {
        let count = super::pending(&queue);
        if count > 0 {
            let _ = app.emit(SHARE_PENDING_EVENT, count);
        }
        return;
    };
    let Ok(app_data) = app.path().app_data_dir() else {
        return;
    };
    let config_dir = app.path().app_config_dir().ok();
    let app = app.clone();
    std::thread::spawn(move || {
        let now = chrono::Local::now().fixed_offset();
        match super::drain(&queue, &root, &app_data, config_dir.as_deref(), &now) {
            Ok(report) => {
                let count = super::saved_count(&report);
                if count > 0 {
                    let _ = app.emit(SHARE_SAVED_EVENT, count);
                }
                if let Some(note) = super::last_note(&report) {
                    queue_file(&app, path_to_string(note));
                }
            }
            Err(e) => log::warn!("share queue not read: {e}"),
        }
    });
}
