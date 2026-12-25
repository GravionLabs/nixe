//! `plugin_remove` (#1948): moves a folder of `.nixe/plugins/` to the trash of the vault and takes
//! the consent to run it back, in this order: the entry of `.nixe/local/plugins.json`, the
//! confirmation of this machine, the folder. A failure in between leaves the plugin off and listed.

use std::path::Path;

use tauri::{AppHandle, Manager, State};

use super::{
    add::forget, enabled_in_vault, list_with, open_vault_key, own_dir, write_json, Enabled, CHANGE,
    ENABLED_FILE, LOCAL_DIR, PLUGINS_DIR,
};
use crate::command_error::{blocking_coded, CommandError};
use crate::AppState;

/// Removes the plugin `id` of `vault`, which must be `expected`; `store` is the app data directory.
/// `id` must be an entry of the plugin list; it needs no valid manifest and no valid id.
pub(crate) fn remove_with(
    vault: &Path,
    store: &Path,
    expected: &str,
    id: &str,
) -> Result<(), CommandError> {
    let key = open_vault_key(vault, expected).map_err(CommandError::plain)?;
    let _lock = CHANGE.lock().unwrap_or_else(|e| e.into_inner());
    // A linked `.nixe` or `.nixe/plugins` is refused here; the list would only be empty.
    let plugins = own_dir(vault, PLUGINS_DIR, false).map_err(CommandError::plain)?;
    // Compared with the names of the list, so no path and no hidden folder passes.
    let listed = list_with(vault, store).map_err(CommandError::plain)?;
    if !listed.plugins.iter().any(|p| p.id == id) {
        return Err(CommandError::plain(format!(
            "not a plugin of the list: {id}"
        )));
    }
    let mut ids = enabled_in_vault(vault);
    if ids.remove(id) {
        let local = own_dir(vault, LOCAL_DIR, false).map_err(CommandError::plain)?;
        write_json(&local, ENABLED_FILE, &Enabled { enabled: ids }).map_err(CommandError::plain)?;
    }
    forget(store, &key, id).map_err(CommandError::plain)?;
    // A link is moved itself; its target stays.
    crate::fileops::trash_path(vault, &plugins.join(id))?;
    Ok(())
}

/// Removes the plugin `id` of the open vault, which must be `vault`.
#[tauri::command]
pub async fn plugin_remove(
    app: AppHandle,
    state: State<'_, AppState>,
    vault: String,
    id: String,
) -> Result<(), CommandError> {
    let root = crate::commands::files::vault_root_of(&state)?;
    let store = app.path().app_data_dir().map_err(|e| e.to_string())?;
    blocking_coded(move || remove_with(&root, &store, &vault, &id)).await
}

#[cfg(test)]
mod tests;
