//! The roots of a workspace: adding, removing and renaming them.

use std::path::{Path, PathBuf};

use super::names::{valid_name, valid_root_name};
use super::{detect_kind, slashes, Locations, Workspace, WorkspaceRoot};
use crate::vault::find_vault_root;

impl Workspace {
    pub fn new(name: &str) -> Result<Workspace, String> {
        Ok(Workspace {
            name: valid_name(name)?,
            roots: Vec::new(),
        })
    }

    /// Adds the folder at `path` (an Obsidian vault is added as its vault root). A folder that is
    /// already a root is not added twice. Returns the new or the existing root.
    ///
    /// A path that starts with `$` (`$Documents/Books`) is a template: it is resolved for this
    /// device and kept next to the resolved path, unless the folder is inside a vault and the
    /// vault root is added instead.
    pub fn add_root(
        &mut self,
        path: &Path,
        locations: &Locations,
    ) -> Result<WorkspaceRoot, String> {
        let written = slashes(path);
        let template = written.starts_with('$').then_some(written);
        let path = match &template {
            Some(t) => PathBuf::from(locations.resolve(t).map_err(|e| format!("{t}: {e}"))?),
            None => path.to_path_buf(),
        };
        let path = path.as_path();
        if !path.is_dir() {
            return Err(format!("{}: not a folder", path.display()));
        }
        let root = dunce::canonicalize(find_vault_root(path))
            .map_err(|e| format!("{}: {e}", path.display()))?;
        let template = template.filter(|_| dunce::canonicalize(path).is_ok_and(|p| p == root));
        let key = slashes(&root);
        if let Some(existing) = self.roots.iter().find(|r| r.path == key) {
            return Ok(existing.clone());
        }
        let base = root
            .file_name()
            .map_or_else(|| key.clone(), |n| n.to_string_lossy().into_owned());
        let entry = WorkspaceRoot {
            name: self.free_name(&base),
            kind: detect_kind(&root),
            path: key,
            template,
        };
        self.roots.push(entry.clone());
        Ok(entry)
    }

    /// Removes the root at `path`; false when there is none.
    pub fn remove_root(&mut self, path: &str) -> bool {
        let before = self.roots.len();
        self.roots.retain(|r| r.path != path);
        self.roots.len() != before
    }

    /// Gives the root at `path` the name `name` (#497): the prefix of its links on every device,
    /// whatever the folder is called. The name is trimmed; it must be a valid link prefix and
    /// differ (case-insensitive) from the name of every other root. Links under the old name are
    /// not rewritten. Returns the stored name.
    pub fn rename_root(&mut self, path: &str, name: &str) -> Result<String, String> {
        let name = valid_root_name(name)?;
        if !self.roots.iter().any(|r| r.path == path) {
            return Err(format!("{path}: not a root of this workspace"));
        }
        if self
            .roots
            .iter()
            .any(|r| r.path != path && r.name.eq_ignore_ascii_case(&name))
        {
            return Err(format!("another root is called \"{name}\" already"));
        }
        let root = self
            .roots
            .iter_mut()
            .find(|r| r.path == path)
            .expect("checked above");
        root.name.clone_from(&name);
        Ok(name)
    }

    /// `base`, or `base (2)`, `base (3)` … when a root has the name already.
    fn free_name(&self, base: &str) -> String {
        let taken = |n: &str| self.roots.iter().any(|r| r.name.eq_ignore_ascii_case(n));
        if !taken(base) {
            return base.to_string();
        }
        (2..)
            .map(|i| format!("{base} ({i})"))
            .find(|n| !taken(n))
            .expect("an unbounded range")
    }
}

/// The roots of a command line (`--vault` given several times): each folder named by its folder
/// name, made unique like in a window (`notes`, `notes (2)`); the same folder twice counts once.
pub fn name_roots(paths: &[PathBuf]) -> Vec<WorkspaceRoot> {
    let mut ws = Workspace {
        name: String::new(),
        roots: Vec::new(),
    };
    for path in paths {
        let key = slashes(path);
        if ws.roots.iter().any(|r| r.path == key) {
            continue;
        }
        let base = path
            .file_name()
            .map_or_else(|| key.clone(), |n| n.to_string_lossy().into_owned());
        let root = WorkspaceRoot {
            name: ws.free_name(&base),
            kind: detect_kind(path),
            path: key,
            template: None,
        };
        ws.roots.push(root);
    }
    ws.roots
}

#[cfg(test)]
mod tests;
