//! Takes the share queue into the open vault of the running mobile app (#945, #1537) and tells the
//! frontend what became of it.

use tauri::{AppHandle, Emitter, Manager, RunEvent};

use crate::{path_to_string, queue_file, AppState};

/// Shared entries wait for a vault (payload: how many).
const SHARE_PENDING_EVENT: &str = "share-queue-pending";
/// Shared entries were saved into the vault (payload: how many).
const SHARE_SAVED_EVENT: &str = "share-queue-saved";

/// Back in the foreground: the links shared meanwhile go into the open vault (#945).
pub fn clip_on_resume(app: &AppHandle, event: &RunEvent) {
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
