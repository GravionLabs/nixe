//! Commands of the workspace: its roots, the own locations and the links across the roots.

use crate::command_error::CommandError;
use std::path::Path;

use tauri::{AppHandle, Manager};

use crate::*;

/// The names of the saved workspaces (#116).
#[tauri::command]
pub(crate) fn workspace_list(app: AppHandle) -> Result<Vec<String>, CommandError> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    Ok(workspace::list(&dir))
}

/// A saved workspace: its roots with their kinds.
#[tauri::command]
pub(crate) fn workspace_load(
    app: AppHandle,
    name: String,
) -> Result<workspace::Workspace, CommandError> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    (workspace::load(&dir, &name, &workspace::Locations::from_app(&app)))
        .map_err(CommandError::from)
}

/// Saves a workspace in the app data directory; nothing is written into its folders.
#[tauri::command]
pub(crate) fn workspace_save(
    app: AppHandle,
    workspace: workspace::Workspace,
) -> Result<(), CommandError> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    (workspace::save(&dir, &workspace)).map_err(CommandError::from)
}

/// Forgets a saved workspace; its folders stay.
#[tauri::command]
pub(crate) fn workspace_delete(app: AppHandle, name: String) -> Result<(), CommandError> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    (workspace::delete(&dir, &name)).map_err(CommandError::from)
}

/// `workspace` with the folder at `path` added as a root (kind detected); changes nothing on disk.
#[tauri::command]
pub(crate) fn workspace_add_root(
    app: AppHandle,
    mut workspace: workspace::Workspace,
    path: String,
) -> Result<workspace::Workspace, CommandError> {
    workspace.add_root(Path::new(&path), &workspace::Locations::from_app(&app))?;
    Ok(workspace)
}

/// The variable forms in which the folder at `path` could be stored as a root (#498): one per
/// location variable whose folder contains it, the deepest first. Empty for a folder elsewhere.
#[tauri::command]
pub(crate) fn workspace_variable_choices(
    app: AppHandle,
    path: String,
) -> Vec<workspace::VariableChoice> {
    // A folder inside a vault is added as the vault, so the choice is about the vault root.
    let root = vault::find_vault_root(Path::new(&path));
    workspace::Locations::from_app(&app).choices_for(&root)
}

/// `workspace` with the root at `path` renamed (#497): its link prefix, independent of the folder
/// name. Refused when the name clashes with another root or is no valid link prefix.
#[tauri::command]
pub(crate) fn workspace_rename_root(
    mut workspace: workspace::Workspace,
    path: String,
    name: String,
) -> Result<workspace::Workspace, CommandError> {
    workspace.rename_root(&path, &name)?;
    Ok(workspace)
}

/// The own location variables of this device (#495) and the picked OneDrive folder.
#[tauri::command]
pub(crate) fn locations_list(app: AppHandle) -> Result<workspace::OwnLocations, CommandError> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    Ok(workspace::OwnLocations::load(&dir))
}

/// Defines the own variable `name` as an existing absolute folder; `previous` is the name it had
/// before a rename. Stored in the app data directory of this device only.
#[tauri::command]
pub(crate) fn locations_set(
    app: AppHandle,
    name: String,
    path: String,
    previous: Option<String>,
) -> Result<workspace::OwnLocations, CommandError> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    let mut own = workspace::OwnLocations::load(&dir);
    own.set(&name, &path, previous.as_deref())?;
    own.save(&dir)?;
    Ok(own)
}

/// Forgets the own variable `name`.
#[tauri::command]
pub(crate) fn locations_remove(
    app: AppHandle,
    name: String,
) -> Result<workspace::OwnLocations, CommandError> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    let mut own = workspace::OwnLocations::load(&dir);
    own.remove(&name);
    own.save(&dir)?;
    Ok(own)
}

/// Stores the OneDrive folder picked among several accounts (`None` forgets the choice).
#[tauri::command]
pub(crate) fn locations_choose_onedrive(
    app: AppHandle,
    path: Option<String>,
) -> Result<workspace::OwnLocations, CommandError> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    let mut own = workspace::OwnLocations::load(&dir);
    own.onedrive = path;
    own.save(&dir)?;
    Ok(own)
}

/// Resolves link targets of a note in the root `from`; a `Root name:` prefix reaches another root.
/// One entry per target, `None` for a missing or ambiguous note.
#[tauri::command]
pub(crate) async fn workspace_resolve_links(
    workspace: workspace::Workspace,
    from: String,
    targets: Vec<String>,
) -> Result<Vec<Option<workspace::ResolvedLink>>, CommandError> {
    (tauri::async_runtime::spawn_blocking(move || {
        let links = workspace::WorkspaceLinks::new(&workspace);
        targets.iter().map(|t| links.resolve(&from, t)).collect()
    })
    .await
    .map_err(|e| e.to_string()))
    .map_err(CommandError::from)
}
