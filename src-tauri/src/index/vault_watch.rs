//! The watcher of the vault: keeps the index behind the changes made outside the app.

use std::path::Path;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use notify::RecursiveMode;
use tauri::{AppHandle, Emitter, Manager};

use super::commands::{IndexState, INDEX_EVENT};
use super::watch::{follow_batch, rescan, VaultChange};
use crate::watcher::{self, Batch, Watch};

/// Event carrying the `VaultChange`s of one debounced batch, after the index applied them.
pub const VAULT_CHANGED_EVENT: &str = "vault-changed";
/// Event carrying the `VaultChange`s a scan found after events were lost or could not be applied.
/// The list may be incomplete, so the frontend also reloads the tree and the open tabs.
pub const VAULT_RESCANNED_EVENT: &str = "vault-rescanned";

/// Watches `root` recursively. Each debounced batch is mapped to changes, applied to the index
/// (after a running scan) and then announced as `vault-changed`. A batch with lost events, or one
/// that cannot be applied, is followed by a scan instead and announced as `vault-rescanned`.
pub(super) fn watch_vault(
    app: &AppHandle,
    db: &Path,
    root: &Path,
    scan_lock: Arc<Mutex<()>>,
) -> Result<Watch, String> {
    let (app, db, vault) = (app.clone(), db.to_path_buf(), root.to_path_buf());
    watcher::watch(
        &[root.to_path_buf()],
        RecursiveMode::Recursive,
        Duration::from_millis(300),
        move |batch: Batch| {
            #[cfg(desktop)]
            crate::scripts::trigger::notice(&app, &batch.paths);
            let _one_at_a_time = scan_lock.lock().unwrap_or_else(|e| e.into_inner());
            follow_batch(
                &db,
                &vault,
                &batch,
                |changes| {
                    let _ = app.emit(VAULT_CHANGED_EVENT, changes);
                },
                || rescan_vault(&app, &db, &vault),
            );
        },
    )
    .map_err(|e| e.to_string())
}

/// Scans the vault again for the watcher and tells the frontend, also when the scan fails: the
/// tree and the open tabs follow the disk without the index.
fn rescan_vault(app: &AppHandle, db: &Path, root: &Path) {
    let outcome = rescan(db, root);
    if let Err(e) = &outcome {
        log::warn!("vault not scanned again: {e}");
    }
    let state = app.state::<IndexState>();
    // Another vault may have been opened while this batch ran.
    if state.db.lock().unwrap().as_deref() != Some(db) {
        return;
    }
    let (changes, notes): (Vec<VaultChange>, _) = match outcome {
        Ok(scanned) => (scanned.changes, Ok(scanned.notes)),
        Err(e) => (Vec::new(), Err(e.to_string())),
    };
    let status = state.status.lock().unwrap().rescanned(notes);
    if let Some(status) = status {
        let _ = app.emit(INDEX_EVENT, status);
    }
    let _ = app.emit(VAULT_RESCANNED_EVENT, &changes);
}
