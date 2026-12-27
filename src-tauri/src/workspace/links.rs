//! Link resolution over the roots of a workspace.

use std::path::Path;

use serde::Serialize;

use super::{Workspace, WorkspaceRoot};
use crate::vault;
use crate::vault::resolve::Resolver;

/// A link target resolved to a note of some root.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct ResolvedLink {
    /// Path of the root.
    pub root: String,
    /// Path of the note, relative to that root.
    pub path: String,
}

/// Link resolution over the roots of a workspace: one resolver per root, built from the root's own
/// files.
pub struct WorkspaceLinks {
    roots: Vec<(WorkspaceRoot, Resolver)>,
}

impl WorkspaceLinks {
    pub fn new(workspace: &Workspace) -> Self {
        let roots = workspace
            .roots
            .iter()
            .map(|r| {
                let files = vault::list_vault_files(Path::new(&r.path));
                (r.clone(), Resolver::new(&files))
            })
            .collect();
        WorkspaceLinks { roots }
    }

    /// Resolves `target` of a note in the root `from` (its path). With a prefix that names a root
    /// (`Root name:Note`) the note is looked up in that root, else in `from`. A prefix that names
    /// no root is part of the note name.
    pub fn resolve(&self, from: &str, target: &str) -> Option<ResolvedLink> {
        if let Some((prefix, rest)) = target.split_once(':') {
            let prefix = prefix.trim();
            if let Some((root, resolver)) = self
                .roots
                .iter()
                .find(|(r, _)| r.name.eq_ignore_ascii_case(prefix))
            {
                return resolver.resolve(rest.trim()).map(|path| ResolvedLink {
                    root: root.path.clone(),
                    path,
                });
            }
        }
        let (root, resolver) = self.roots.iter().find(|(r, _)| r.path == from)?;
        resolver.resolve(target).map(|path| ResolvedLink {
            root: root.path.clone(),
            path,
        })
    }
}

#[cfg(test)]
mod tests;
