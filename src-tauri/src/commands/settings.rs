//! Commands of the settings, the appearance, the folds, the bookmarks and the menu shortcuts.

use tauri::{AppHandle, Manager, State};

use super::files::vault_root_of;
use crate::*;

/// The app settings file of the app config directory; `None` when there is none yet.
#[tauri::command]
pub(crate) fn read_app_settings(app: AppHandle) -> Result<Option<String>, String> {
    let dir = app.path().app_config_dir().map_err(|e| e.to_string())?;
    settings::read_settings(&dir)
}

/// Replaces the app settings file of the app config directory.
#[tauri::command]
pub(crate) fn write_app_settings(app: AppHandle, content: String) -> Result<(), String> {
    let dir = app.path().app_config_dir().map_err(|e| e.to_string())?;
    settings::write_settings(&dir, &content)
}

/// The `.css` files of `kind` (`themes` or `snippets`) in the app config directory (#114); creates the folders.
#[tauri::command]
pub(crate) fn read_appearance(
    app: AppHandle,
    kind: String,
) -> Result<Vec<appearance::CssFile>, String> {
    let dir = app.path().app_config_dir().map_err(|e| e.to_string())?;
    appearance::ensure_folders(&dir)?;
    appearance::read_css(&dir, &kind)
}

/// The app config directory, where `themes/` and `snippets/` live.
#[tauri::command]
pub(crate) fn appearance_dir(app: AppHandle) -> Result<String, String> {
    let dir = app.path().app_config_dir().map_err(|e| e.to_string())?;
    Ok(dir.to_string_lossy().into_owned())
}

/// The fold state file of the app data directory; `None` when there is none yet.
#[tauri::command]
pub(crate) fn read_folds(app: AppHandle) -> Result<Option<String>, String> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    folds::read_folds(&dir)
}

/// Replaces the fold state file of the app data directory.
#[tauri::command]
pub(crate) fn write_folds(app: AppHandle, content: String) -> Result<(), String> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    folds::write_folds(&dir, &content)
}

/// `.nixe/bookmarks.json` of the open vault, else `.obsidian/bookmarks.json`; `None` when it has none.
#[tauri::command]
pub(crate) fn read_vault_bookmarks(state: State<'_, AppState>) -> Result<Option<String>, String> {
    bookmarks::read_vault(&vault_root_of(&state)?)
}

/// Replaces `.nixe/bookmarks.json` of the open vault (`.nixe/` is created when missing).
#[tauri::command]
pub(crate) fn write_vault_bookmarks(
    state: State<'_, AppState>,
    content: String,
) -> Result<(), String> {
    bookmarks::write_vault(&vault_root_of(&state)?, &content)
}

/// The folders added to the open vault (`.nixe/workspace.json`); `None` when it stores none.
#[tauri::command]
pub(crate) fn read_vault_workspace(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<Option<workspace::Workspace>, String> {
    let locations = workspace::Locations::from_app(&app);
    workspace::load_vault(&vault_root_of(&state)?, &locations)
}

/// Stores the folders of `workspace` in `.nixe/workspace.json` of the open vault.
#[tauri::command]
pub(crate) fn write_vault_workspace(
    state: State<'_, AppState>,
    workspace: workspace::Workspace,
) -> Result<(), String> {
    workspace::save_vault(&vault_root_of(&state)?, &workspace)
}

/// The bookmarks file of the app data directory; `None` when there is none yet.
#[tauri::command]
pub(crate) fn read_app_bookmarks(app: AppHandle) -> Result<Option<String>, String> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    bookmarks::read_app(&dir)
}

/// Replaces the bookmarks file of the app data directory.
#[tauri::command]
pub(crate) fn write_app_bookmarks(app: AppHandle, content: String) -> Result<(), String> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    bookmarks::write_app(&dir, &content)
}

/// Shows the user's shortcuts in the native menu: the accelerator per menu item id, `null` for none.
#[tauri::command]
pub(crate) fn set_menu_shortcuts(
    app: AppHandle,
    shortcuts: std::collections::HashMap<String, Option<String>>,
) -> usize {
    #[cfg(desktop)]
    return menu::apply_shortcuts(&app, &menu::clean_shortcuts(shortcuts));
    #[cfg(not(desktop))]
    {
        let _ = (app, shortcuts);
        0
    }
}

/// The Obsidian settings of the open vault, with the file each one comes from.
#[tauri::command]
pub(crate) fn obsidian_settings(
    state: State<'_, AppState>,
) -> Result<Vec<settings::ObsidianSetting>, String> {
    Ok(settings::obsidian_settings(&vault_root_of(&state)?))
}
