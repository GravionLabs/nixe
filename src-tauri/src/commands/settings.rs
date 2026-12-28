//! Commands of the settings, the appearance, the folds, the bookmarks, the saved searches and the menu shortcuts.

use crate::command_error::CommandError;
#[cfg(desktop)]
use crate::menu;
use crate::{appearance, bookmarks, folds, searches, settings, workspace, AppState, Path};
use tauri::{AppHandle, Manager, State};

use super::files::vault_root_of;

/// The app settings file of the app config directory; `None` when there is none yet.
#[tauri::command]
pub(crate) fn read_app_settings(app: AppHandle) -> Result<Option<String>, CommandError> {
    let dir = app.path().app_config_dir().map_err(|e| e.to_string())?;
    (settings::read_settings(&dir)).map_err(CommandError::read)
}

/// Replaces the app settings file of the app config directory.
#[tauri::command]
pub(crate) fn write_app_settings(app: AppHandle, content: String) -> Result<(), CommandError> {
    let dir = app.path().app_config_dir().map_err(|e| e.to_string())?;
    (settings::write_settings(&dir, &content)).map_err(CommandError::from)
}

/// The `.css` files of `kind` (`themes` or `snippets`) in the app config directory (#114); creates the folders.
#[tauri::command]
pub(crate) fn read_appearance(
    app: AppHandle,
    kind: String,
) -> Result<Vec<appearance::CssFile>, CommandError> {
    let dir = app.path().app_config_dir().map_err(|e| e.to_string())?;
    appearance::ensure_folders(&dir)?;
    (appearance::read_css(&dir, &kind)).map_err(CommandError::read)
}

/// The app config directory, where `themes/` and `snippets/` live.
#[tauri::command]
pub(crate) fn appearance_dir(app: AppHandle) -> Result<String, CommandError> {
    let dir = app.path().app_config_dir().map_err(|e| e.to_string())?;
    Ok(dir.to_string_lossy().into_owned())
}

/// The fold state file of the app data directory; `None` when there is none yet.
#[tauri::command]
pub(crate) fn read_folds(app: AppHandle) -> Result<Option<String>, CommandError> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    (folds::read_folds(&dir)).map_err(CommandError::read)
}

/// Replaces the fold state file of the app data directory.
#[tauri::command]
pub(crate) fn write_folds(app: AppHandle, content: String) -> Result<(), CommandError> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    (folds::write_folds(&dir, &content)).map_err(CommandError::from)
}

/// `.nixe/bookmarks.json` of the open vault; `None` when it has none.
#[tauri::command]
pub(crate) fn read_vault_bookmarks(
    state: State<'_, AppState>,
) -> Result<Option<String>, CommandError> {
    (bookmarks::read_vault(&vault_root_of(&state)?)).map_err(CommandError::read)
}

/// Replaces `.nixe/bookmarks.json` of the open vault (`.nixe/` is created when missing).
#[tauri::command]
pub(crate) fn write_vault_bookmarks(
    state: State<'_, AppState>,
    content: String,
) -> Result<(), CommandError> {
    (bookmarks::write_vault(&vault_root_of(&state)?, &content)).map_err(CommandError::from)
}

/// `.nixe/searches.json` of the open vault, which must be `root`; `None` when it has none.
#[tauri::command]
pub(crate) fn read_vault_searches(
    state: State<'_, AppState>,
    root: String,
) -> Result<Option<String>, CommandError> {
    let vault = searches::same_vault(vault_root_of(&state)?, Path::new(&root))?;
    (searches::read(&vault)).map_err(CommandError::read)
}

/// Replaces `.nixe/searches.json` of the open vault, which must be `root` (`.nixe/` is created when missing).
#[tauri::command]
pub(crate) fn write_vault_searches(
    state: State<'_, AppState>,
    root: String,
    content: String,
) -> Result<(), CommandError> {
    let vault = searches::same_vault(vault_root_of(&state)?, Path::new(&root))?;
    (searches::write(&vault, &content)).map_err(CommandError::from)
}

/// The folders added to the open vault (`.nixe/workspace.json`); `None` when it stores none.
#[tauri::command]
pub(crate) fn read_vault_workspace(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<Option<workspace::Workspace>, CommandError> {
    let locations = workspace::Locations::from_app(&app);
    (workspace::load_vault(&vault_root_of(&state)?, &locations)).map_err(CommandError::read)
}

/// Stores the folders of `workspace` in `.nixe/workspace.json` of the open vault.
#[tauri::command]
pub(crate) fn write_vault_workspace(
    state: State<'_, AppState>,
    workspace: workspace::Workspace,
) -> Result<(), CommandError> {
    (workspace::save_vault(&vault_root_of(&state)?, &workspace)).map_err(CommandError::from)
}

/// The bookmarks file of the app data directory; `None` when there is none yet.
#[tauri::command]
pub(crate) fn read_app_bookmarks(app: AppHandle) -> Result<Option<String>, CommandError> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    (bookmarks::read_app(&dir)).map_err(CommandError::read)
}

/// Replaces the bookmarks file of the app data directory.
#[tauri::command]
pub(crate) fn write_app_bookmarks(app: AppHandle, content: String) -> Result<(), CommandError> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    (bookmarks::write_app(&dir, &content)).map_err(CommandError::from)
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

/// The settings of the open vault that Obsidian also has, with the file they come from.
#[tauri::command]
pub(crate) fn obsidian_settings(
    state: State<'_, AppState>,
) -> Result<Vec<settings::ObsidianSetting>, CommandError> {
    Ok(settings::obsidian_settings(&vault_root_of(&state)?))
}
