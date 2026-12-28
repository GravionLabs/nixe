//! The stored form of a workspace: the saved workspaces in the app data directory and the
//! `.nixe/workspace.json` of a vault.

use std::fs;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

use super::names::valid_name;
use super::{slashes, Locations, RootKind, Workspace, WorkspaceRoot, DIR};

/// Upper bound for a workspace file.
const MAX_BYTES: u64 = 1024 * 1024;

/// A root as it is stored in the file: the template, else the path.
#[derive(Serialize, Deserialize)]
struct StoredRoot {
    path: String,
    name: String,
    kind: RootKind,
}

#[derive(Serialize, Deserialize)]
struct StoredWorkspace {
    name: String,
    roots: Vec<StoredRoot>,
}

impl StoredRoot {
    fn of(root: &WorkspaceRoot) -> StoredRoot {
        StoredRoot {
            path: root.template.clone().unwrap_or_else(|| root.path.clone()),
            name: root.name.clone(),
            kind: root.kind,
        }
    }

    fn resolve(self, locations: &Locations) -> WorkspaceRoot {
        if !self.path.starts_with('$') {
            return WorkspaceRoot {
                path: self.path,
                template: None,
                name: self.name,
                kind: self.kind,
            };
        }
        WorkspaceRoot {
            // An unresolved variable keeps the template as path: no folder, so it is skipped.
            path: locations
                .resolve(&self.path)
                .unwrap_or_else(|_| self.path.clone()),
            template: Some(self.path),
            name: self.name,
            kind: self.kind,
        }
    }
}

fn file_of(dir: &Path, name: &str) -> Result<PathBuf, String> {
    Ok(dir.join(DIR).join(format!("{}.json", valid_name(name)?)))
}

/// Atomically saves `workspace` below the app data directory `dir`, replacing one of that name.
/// A root with a template is saved with the template, not the resolved path.
pub fn save(dir: &Path, workspace: &Workspace) -> Result<(), String> {
    let target = file_of(dir, &workspace.name)?;
    let folder = target.parent().expect("a file below the folder");
    fs::create_dir_all(folder).map_err(|e| format!("{}: {e}", folder.display()))?;
    let stored = StoredWorkspace {
        name: workspace.name.clone(),
        roots: workspace.roots.iter().map(StoredRoot::of).collect(),
    };
    let json = serde_json::to_string_pretty(&stored).map_err(|e| e.to_string())?;
    crate::write::write_atomic(&target, json.as_bytes())
        .map_err(|e| format!("{}: {e}", target.display()))
}

/// The saved workspace `name`; roots whose folder is gone stay in it (the UI marks them). A root
/// saved with a template (`$Home/x`) gets the path it resolves to on this device; one whose
/// variable has no value here keeps the template as its path, which is no folder.
pub fn load(dir: &Path, name: &str, locations: &Locations) -> Result<Workspace, String> {
    let file = file_of(dir, name)?;
    let len = fs::metadata(&file)
        .map_err(|e| format!("workspace \"{name}\": {e}"))?
        .len();
    if len > MAX_BYTES {
        return Err("workspace file too large".into());
    }
    let text = fs::read_to_string(&file).map_err(|e| format!("workspace \"{name}\": {e}"))?;
    let stored: StoredWorkspace =
        serde_json::from_str(&text).map_err(|e| format!("workspace \"{name}\": {e}"))?;
    Ok(Workspace {
        name: valid_name(name)?,
        roots: stored
            .roots
            .into_iter()
            .map(|r| r.resolve(locations))
            .collect(),
    })
}

/// File inside `.nixe/` of a vault that holds the folders added to it (#855).
pub const VAULT_FILE: &str = "workspace.json";
/// How the vault file writes the vault's own folder, which is no path of one device.
const VAULT_SELF: &str = ".";

fn vault_file(vault: &Path) -> PathBuf {
    vault.join(".nixe").join(VAULT_FILE)
}

fn read_stored(file: &Path) -> Result<Option<StoredWorkspace>, String> {
    let fail = |e: String| format!("{}: {e}", file.display());
    let len = match fs::metadata(file) {
        Ok(meta) => meta.len(),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(e) => return Err(fail(e.to_string())),
    };
    if len > MAX_BYTES {
        return Err(fail("workspace file too large".into()));
    }
    let text = fs::read_to_string(file).map_err(|e| fail(e.to_string()))?;
    serde_json::from_str(&text)
        .map(Some)
        .map_err(|e| fail(e.to_string()))
}

/// Saves the folders of `workspace` in `.nixe/workspace.json` of `vault`: the vault's own root as
/// `.`, a root with a template as the template. With no further root and the vault under its folder
/// name there is nothing to keep, and the file is removed. A file that cannot be read is never
/// replaced.
pub fn save_vault(vault: &Path, workspace: &Workspace) -> Result<(), String> {
    let target = vault_file(vault);
    read_stored(&target)?;
    let canon = |p: &Path| dunce::canonicalize(p).unwrap_or_else(|_| p.to_path_buf());
    let own = canon(vault);
    let default_name = own.file_name().map(|n| n.to_string_lossy().into_owned());
    let mut plain = true;
    let roots: Vec<StoredRoot> = workspace
        .roots
        .iter()
        .map(|root| {
            let mut stored = StoredRoot::of(root);
            if canon(Path::new(&root.path)) == own {
                stored.path = VAULT_SELF.into();
                plain &= default_name.as_deref() == Some(root.name.as_str());
            } else {
                plain = false;
            }
            stored
        })
        .collect();
    // Neither the removal nor the write follows a link out of the vault.
    let within = || {
        crate::write::create_parents_in_root(vault, &target)
            .map_err(|e| format!("{}: {e}", target.display()))
    };
    if plain {
        if fs::symlink_metadata(&target).is_ok() {
            within()?;
        }
        return match fs::remove_file(&target) {
            Ok(()) => Ok(()),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
            Err(e) => Err(format!("{}: {e}", target.display())),
        };
    }
    let stored = StoredWorkspace {
        name: String::new(),
        roots,
    };
    let json = serde_json::to_string_pretty(&stored).map_err(|e| e.to_string())?;
    crate::write::write_atomic(&within()?, json.as_bytes())
        .map_err(|e| format!("{}: {e}", target.display()))
}

/// The folders stored in `vault`, resolved for this device like those of [`load`]; the vault's own
/// root gets the path `vault` as given. `None` when the vault stores none.
pub fn load_vault(vault: &Path, locations: &Locations) -> Result<Option<Workspace>, String> {
    let Some(stored) = read_stored(&vault_file(vault))? else {
        return Ok(None);
    };
    let roots = stored
        .roots
        .into_iter()
        .map(|mut root| {
            if root.path == VAULT_SELF {
                root.path = slashes(vault);
                // The vault is a folder whatever its name starts with.
                return WorkspaceRoot {
                    path: root.path,
                    template: None,
                    name: root.name,
                    kind: root.kind,
                };
            }
            root.resolve(locations)
        })
        .collect();
    Ok(Some(Workspace {
        name: String::new(),
        roots,
    }))
}

/// The names of the saved workspaces, sorted.
pub fn list(dir: &Path) -> Vec<String> {
    let mut names: Vec<String> = fs::read_dir(dir.join(DIR))
        .into_iter()
        .flatten()
        .flatten()
        .filter_map(|e| {
            let file = e.file_name().to_string_lossy().into_owned();
            file.strip_suffix(".json").map(str::to_string)
        })
        .filter(|n| valid_name(n).is_ok())
        .collect();
    names.sort_by_key(|n| n.to_lowercase());
    names
}

/// Deletes the saved workspace `name` (only its file; no folder is touched).
pub fn delete(dir: &Path, name: &str) -> Result<(), String> {
    let file = file_of(dir, name)?;
    match fs::remove_file(&file) {
        Ok(()) => Ok(()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(e) => Err(format!("{}: {e}", file.display())),
    }
}

#[cfg(test)]
mod tests;
