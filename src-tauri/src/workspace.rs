//! Workspaces (#116): several folders ("roots") in one window. The folders added to a vault are
//! stored in its `.nixe/workspace.json`; a workspace saved under a name is a list in the app data
//! directory (`workspaces/<name>.json`). Nothing is written into the added folders. Each root keeps its own kind, its own file list (so its own link resolution) and its
//! own index (`index::index_path` is per root path).
//!
//! A wikilink resolves inside the root of the note that holds it. A link to a note of another root
//! names that root with a prefix: `[[Root name:Note]]`, `[[Root name:folder/Note#Heading]]`.
//!
//! Here: the types of a workspace and the kind of a folder. In `workspace/`: `locations` (the
//! `$Name` variables), `roots` (adding, removing and renaming roots), `names` (which names work),
//! `store` (the workspace files) and `links` (link resolution over the roots).

mod links;
mod locations;
mod names;
mod roots;
mod store;
#[cfg(test)]
mod test_support;

use std::path::Path;

use serde::{Deserialize, Serialize};

pub use links::{ResolvedLink, WorkspaceLinks};
pub use locations::{
    Locations, OwnLocations, Platform, Unresolved, VariableChoice, BUILTIN_VARIABLES,
    LOCATIONS_FILE,
};
pub use roots::name_roots;
pub use store::{delete, list, load, load_vault, save, save_vault, VAULT_FILE};

/// Folder of the saved workspaces inside the app data directory.
pub(crate) const DIR: &str = "workspaces";

/// What a root is; it decides how the root's notes are read.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum RootKind {
    /// Has an `.obsidian/` folder.
    Obsidian,
    /// An Azure DevOps wiki: a `.order` file or an `.attachments/` folder at the top.
    Wiki,
    /// Any other folder of Markdown files.
    Folder,
}

/// One folder of a workspace.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct WorkspaceRoot {
    /// Absolute path on this device, forward slashes. For a root with a `template` the resolved
    /// path; the rest of the core only reads this. A root whose variable is unresolved keeps the
    /// template here, which is no existing folder.
    pub path: String,
    /// The path as written (`$Documents/Books`, `$$Archive/notes`) when it starts with `$`; saved
    /// instead of the resolved path so the file holds no device-specific path.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub template: Option<String>,
    /// The name that a link prefix uses; unique in the workspace.
    pub name: String,
    pub kind: RootKind,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Workspace {
    pub name: String,
    pub roots: Vec<WorkspaceRoot>,
}

/// The kind of the folder at `path`.
pub fn detect_kind(path: &Path) -> RootKind {
    if path.join(".obsidian").is_dir() {
        RootKind::Obsidian
    } else if path.join(".order").is_file() || path.join(".attachments").is_dir() {
        RootKind::Wiki
    } else {
        RootKind::Folder
    }
}

fn slashes(path: &Path) -> String {
    path.to_string_lossy().replace('\\', "/")
}
