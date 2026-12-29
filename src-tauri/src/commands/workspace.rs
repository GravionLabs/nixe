//! Commands of the workspace: its roots, the own locations and the links across the roots.

use crate::command_error::CommandError;
use crate::{path_to_string, vault, workspace};
use std::path::{Component, Path, PathBuf};

use tauri::{AppHandle, Manager};

use crate::access::Access;

/// Refuses a network path that was not chosen: looking at it already signs in to its server.
fn probe(app: &AppHandle, path: &str) -> Result<(), CommandError> {
    if app.state::<Access>().may_probe(Path::new(path)) {
        Ok(())
    } else {
        Err(CommandError::coded(
            crate::command_error::ErrorCode::NotChosen,
            format!("not a folder that was chosen: {path}"),
        )
        .with("path", path))
    }
}

/// The folder of a remembered vault on this device. iOS may move the app container with an update,
/// so a path below an old `Documents` folder is looked for below `documents`. `None` when there
/// is no such folder.
fn vault_on_this_device(stored: &Path, documents: &Path) -> Option<PathBuf> {
    if stored.is_dir() {
        return Some(stored.to_path_buf());
    }
    let mut parts = stored.components();
    parts.find(|part| part.as_os_str() == "Documents")?;
    let rest = parts.as_path();
    if !rest
        .components()
        .all(|part| matches!(part, Component::Normal(_)))
    {
        return None;
    }
    Some(documents.join(rest)).filter(|folder| folder.is_dir())
}

/// The folders of `documents` that are not hidden, sorted by name.
fn vaults_in(documents: &Path) -> std::io::Result<Vec<PathBuf>> {
    let mut vaults: Vec<PathBuf> = std::fs::read_dir(documents)?
        .filter_map(Result::ok)
        .filter(|entry| entry.file_type().is_ok_and(|kind| kind.is_dir()))
        .filter(|entry| !entry.file_name().to_string_lossy().starts_with('.'))
        .map(|entry| entry.path())
        .collect();
    vaults.sort_by_cached_key(|path| path.to_string_lossy().to_lowercase());
    Ok(vaults)
}

/// Where the remembered vault at `path` is now (iOS); `None` when it is gone.
#[tauri::command]
pub(crate) fn relocate_vault(app: AppHandle, path: String) -> Result<Option<String>, CommandError> {
    if !app.state::<Access>().may_probe(Path::new(&path)) {
        return Ok(None);
    }
    let documents = app.path().document_dir().map_err(|e| e.to_string())?;
    Ok(vault_on_this_device(Path::new(&path), &documents).map(|p| path_to_string(&p)))
}

/// The vaults in the Documents folder of the app (the start page on iOS).
#[tauri::command]
pub(crate) fn device_vaults(app: AppHandle) -> Result<Vec<String>, CommandError> {
    let documents = app.path().document_dir().map_err(|e| e.to_string())?;
    let vaults = vaults_in(&documents).map_err(|e| CommandError::read(e.to_string()))?;
    Ok(vaults.iter().map(|p| path_to_string(p)).collect())
}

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
    probe(&app, &path)?;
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
    if probe(&app, &path).is_err() {
        return Vec::new();
    }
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
    probe(&app, &path)?;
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
    app: AppHandle,
    mut workspace: workspace::Workspace,
    from: String,
    targets: Vec<String>,
) -> Result<Vec<Option<workspace::ResolvedLink>>, CommandError> {
    let access = app.state::<crate::access::Access>();
    workspace
        .roots
        .retain(|root| access.covers_folder(Path::new(&root.path)));
    (tauri::async_runtime::spawn_blocking(move || {
        let links = workspace::WorkspaceLinks::new(&workspace);
        targets.iter().map(|t| links.resolve(&from, t)).collect()
    })
    .await
    .map_err(|e| e.to_string()))
    .map_err(CommandError::from)
}

#[cfg(test)]
mod device_tests {
    use super::*;
    use crate::test_dir::TestDir;

    #[test]
    fn a_vault_of_an_old_container_is_found_below_the_current_documents() {
        let root = TestDir::new("nixe-device-vault-");
        let documents = root.join("new/Documents");
        std::fs::create_dir_all(documents.join("notes/Documents")).unwrap();
        std::fs::write(documents.join("file.md"), "x").unwrap();
        let old = |rest: &str| root.join("old/Documents").join(rest);

        assert_eq!(
            vault_on_this_device(&old("notes"), &documents),
            Some(documents.join("notes"))
        );
        assert_eq!(
            vault_on_this_device(&old("notes/Documents"), &documents),
            Some(documents.join("notes/Documents"))
        );
        assert_eq!(
            vault_on_this_device(&documents.join("notes"), &documents),
            Some(documents.join("notes"))
        );
        for gone in [old("missing"), old("file.md"), old("../Documents/notes")] {
            assert_eq!(vault_on_this_device(&gone, &documents), None, "{gone:?}");
        }
        assert_eq!(
            vault_on_this_device(&root.join("old/notes"), &documents),
            None
        );
    }

    #[test]
    fn the_vaults_of_documents_are_its_visible_folders_by_name() {
        let documents = TestDir::new("nixe-device-vaults-");
        for dir in ["work", "Notes", ".Trash"] {
            std::fs::create_dir(documents.join(dir)).unwrap();
        }
        std::fs::write(documents.join("loose.md"), "x").unwrap();
        assert_eq!(
            vaults_in(&documents).unwrap(),
            vec![documents.join("Notes"), documents.join("work")]
        );
    }
}
