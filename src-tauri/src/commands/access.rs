//! The native questions of the core and what they grant, see [`crate::access`].

use std::path::{Path, PathBuf};

use tauri::{AppHandle, Manager};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind};
use tauri_plugin_opener::OpenerExt;

use crate::access::{shown_folder, Access};
use crate::command_error::{CommandError, ErrorCode};
use crate::open::{open_rule, OpenRule};
use crate::settings::{self, Language};
use crate::vault;

/// The language of the app, for the texts of the native questions.
pub(crate) fn german(app: &AppHandle) -> bool {
    settings::app_language(app) == Language::De
}

/// A native yes/no question. Only the user can answer it: no script of the webview does.
pub(crate) async fn confirm(app: &AppHandle, title: &str, message: String, ok: &str) -> bool {
    let cancel = if german(app) { "Abbrechen" } else { "Cancel" };
    let dialog = app
        .dialog()
        .message(message)
        .title(title)
        .kind(MessageDialogKind::Warning)
        .buttons(MessageDialogButtons::OkCancelCustom(
            ok.to_string(),
            cancel.to_string(),
        ));
    // The dialog runs on the main thread, so the wait for it does not.
    tauri::async_runtime::spawn_blocking(move || dialog.blocking_show())
        .await
        .unwrap_or(false)
}

/// Lets the asset protocol (images of notes) serve `path`, an allow that grants nothing.
pub(crate) fn allow_assets(app: &AppHandle, path: &Path) {
    let access = app.state::<Access>();
    let scope = app.asset_protocol_scope();
    access.expect_own_allow(path);
    let allowed = if path.is_dir() {
        scope.allow_directory(path, true)
    } else {
        scope.allow_file(path)
    };
    if let Err(e) = allowed {
        log::warn!("asset scope {}: {e}", path.display());
    }
}

/// The images that go with the chosen `path`.
fn allow_shown(app: &AppHandle, path: &Path) {
    if let Some(folder) = shown_folder(path) {
        allow_assets(app, &folder);
    }
}

/// Grants the file or folder the user chose outside a dialog of the webview (command line, file
/// association, a native question).
pub(crate) fn choose(app: &AppHandle, path: &Path) {
    app.state::<Access>().grant(path);
    allow_assets(app, path);
    allow_shown(app, path);
}

/// Follows what Tauri adds to the asset scope for a native dialog or a drop on the window.
pub(crate) fn observe_choices(app: &AppHandle) {
    let handle = app.clone();
    app.asset_protocol_scope().listen(move |event| {
        if let tauri::scope::fs::Event::PathAllowed(path) = event {
            if handle.state::<Access>().observed(path) {
                allow_shown(&handle, path);
            }
        }
    });
}

/// Opens what the grants of earlier runs cover to the asset protocol.
pub(crate) fn restore_assets(app: &AppHandle) {
    let grants = app.state::<Access>().grants();
    for folder in &grants.folders {
        allow_assets(app, folder);
    }
    for file in &grants.files {
        allow_assets(app, file);
        allow_shown(app, file);
    }
}

/// True when `folder` is chosen; else asks the user once per run.
async fn ask_folder(app: &AppHandle, folder: &Path) -> bool {
    let access = app.state::<Access>();
    if access.covers_folder(folder) {
        return true;
    }
    if !access.may_probe(folder) || !folder.is_dir() || access.was_declined(folder) {
        return false;
    }
    let (title, message, ok) = if german(app) {
        (
            "Zugriff auf Ordner erlauben",
            format!(
                "Nixe darf in diesem Ordner Dateien lesen und ändern:\n\n{}",
                folder.display()
            ),
            "Erlauben",
        )
    } else {
        (
            "Allow access to folder",
            format!(
                "Nixe may read and change files in this folder:\n\n{}",
                folder.display()
            ),
            "Allow",
        )
    };
    if confirm(app, title, message, ok).await {
        choose(app, folder);
        true
    } else {
        access.decline(folder);
        false
    }
}

/// Asks for access to the folder at `path`, which the webview wants to open (a recent vault, a
/// stored root of a workspace), unless the user chose it before. A folder inside a vault asks for
/// the vault as well. False for a folder that is missing or declined.
#[tauri::command]
pub(crate) async fn request_folder_access(app: AppHandle, path: String) -> bool {
    let path = PathBuf::from(path);
    if !ask_folder(&app, &path).await {
        return false;
    }
    let root = vault::find_vault_root(&path);
    if root != path {
        ask_folder(&app, &root).await;
    }
    true
}

/// Opens the file at `path` with the app of the system, the only way the webview has to do that.
/// The file must be one it may read; a program or script is refused, and anything that is no known
/// document asks natively first. Declining does nothing.
#[tauri::command]
pub(crate) async fn open_file(app: AppHandle, path: String) -> Result<(), CommandError> {
    let real = app.state::<Access>().readable(Path::new(&path))?;
    match open_rule(&real) {
        OpenRule::Open => {}
        OpenRule::Ask => {
            let (title, text, ok) = if german(&app) {
                (
                    "Datei öffnen",
                    "Diese Datei mit der App des Systems öffnen? Öffne nur Dateien, denen du vertraust.",
                    "Öffnen",
                )
            } else {
                (
                    "Open file",
                    "Open this file with the app of the system? Only open files you trust.",
                    "Open",
                )
            };
            let message = format!("{text}\n\n{}", real.display());
            if !confirm(&app, title, message, ok).await {
                return Ok(());
            }
        }
        OpenRule::Refuse => {
            return Err(CommandError::coded(
                ErrorCode::NotOpenable,
                format!("not opened, it can run code: {}", real.display()),
            )
            .with("path", &path));
        }
    }
    app.opener()
        .open_path(real.to_string_lossy(), None::<&str>)
        .map_err(|e| CommandError::from(e.to_string()))
}

/// Shows the file or folder at `path` in the file manager, which runs nothing.
#[tauri::command]
pub(crate) async fn reveal_path(app: AppHandle, path: String) -> Result<(), CommandError> {
    if !app.state::<Access>().may_probe(Path::new(&path)) {
        return Err(CommandError::coded(
            ErrorCode::NotChosen,
            format!("not in a folder that was chosen: {path}"),
        )
        .with("path", &path));
    }
    app.opener()
        .reveal_item_in_dir(&path)
        .map_err(|e| CommandError::from(e.to_string()))
}
