//! File operations of the sidebar (#69): create, rename and trash, all confined to the vault root.
//! Every path is checked after symlinks are resolved, so a link cannot lead out of the root.

use std::fs;
use std::path::{Component, Path, PathBuf};

use serde::Serialize;

use crate::vault::config::{self, Config};

/// Where a new note goes: `newNotes.location` `current` of `.nixe/config.json` for the folder of
/// the current note, else `newNotes.folder` or the role `inbox`, else `.obsidian/app.json`, else the
/// vault root.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NewNoteLocation {
    /// `root`, `current` or `folder`.
    pub location: String,
    /// Vault-relative folder for `folder`, forward slashes; empty otherwise.
    pub folder: String,
}

/// A value and the vault-relative file it was read from.
pub type Sourced = (String, &'static str);

const APP_JSON: &str = ".obsidian/app.json";
const TEMPLATES_JSON: &str = ".obsidian/templates.json";
const DAILY_JSON: &str = ".obsidian/daily-notes.json";

/// The new-note folder setting and its source; the vault root when nothing sets it.
pub fn new_note_location_sourced(root: &Path) -> (NewNoteLocation, &'static str) {
    let config = Config::load(root);
    let location = config.new_note_location();
    if location == Some("current") {
        return (
            NewNoteLocation {
                location: "current".into(),
                folder: String::new(),
            },
            config::SOURCE,
        );
    }
    if let Some(folder) = config.new_note_folder() {
        return (
            NewNoteLocation {
                location: "folder".into(),
                folder,
            },
            config::SOURCE,
        );
    }
    if location == Some("folder") {
        // `folder` without a folder: the vault root, as the configuration says so.
        return (
            NewNoteLocation {
                location: "root".into(),
                folder: String::new(),
            },
            config::SOURCE,
        );
    }
    (new_note_location_obsidian(root), APP_JSON)
}

pub fn new_note_location(root: &Path) -> NewNoteLocation {
    new_note_location_sourced(root).0
}

fn new_note_location_obsidian(root: &Path) -> NewNoteLocation {
    let default = NewNoteLocation {
        location: "root".into(),
        folder: String::new(),
    };
    let Ok(text) = fs::read_to_string(root.join(".obsidian").join("app.json")) else {
        return default;
    };
    let Ok(json) = serde_json::from_str::<serde_json::Value>(&text) else {
        return default;
    };
    let folder = json
        .get("newFileFolderPath")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .replace('\\', "/")
        .trim_matches('/')
        .to_string();
    match json.get("newFileLocation").and_then(|v| v.as_str()) {
        Some("current") => NewNoteLocation {
            location: "current".into(),
            folder: String::new(),
        },
        Some("folder") if !folder.is_empty() => NewNoteLocation {
            location: "folder".into(),
            folder,
        },
        _ => default,
    }
}

/// The template folder (`templates.folder` or the role `templates` of `.nixe/config.json`, else
/// `.obsidian/templates.json`) with its source; vault-relative with forward slashes. `None` when
/// nothing sets it.
pub fn template_folder_sourced(root: &Path) -> Option<Sourced> {
    if let Some(folder) = Config::load(root).template_folder() {
        return Some((folder, config::SOURCE));
    }
    let text = fs::read_to_string(root.join(".obsidian").join("templates.json")).ok()?;
    let json = serde_json::from_str::<serde_json::Value>(&text).ok()?;
    let folder = json
        .get("folder")?
        .as_str()?
        .replace('\\', "/")
        .trim_matches('/')
        .to_string();
    (!folder.is_empty()).then_some((folder, TEMPLATES_JSON))
}

pub fn template_folder(root: &Path) -> Option<String> {
    template_folder_sourced(root).map(|(folder, _)| folder)
}

/// The Daily notes settings, each key from `.nixe/config.json` and else from
/// `.obsidian/daily-notes.json`; a key that is missing, empty or not a string is `None`. Folder
/// and template are vault-relative with forward slashes.
#[derive(Debug, Default, Clone, PartialEq, Eq, serde::Serialize)]
pub struct DailyNotesConfig {
    pub folder: Option<String>,
    pub format: Option<String>,
    pub template: Option<String>,
}

/// The Daily notes settings with the source of each key.
#[derive(Debug, Default, Clone, PartialEq, Eq)]
pub struct DailyNotesSourced {
    pub folder: Option<Sourced>,
    pub format: Option<Sourced>,
    pub template: Option<Sourced>,
}

pub fn daily_notes_sourced(root: &Path) -> DailyNotesSourced {
    let config = Config::load(root);
    let json = fs::read_to_string(root.join(".obsidian").join("daily-notes.json"))
        .ok()
        .and_then(|t| serde_json::from_str::<serde_json::Value>(&t).ok());
    let text = |key: &str| {
        json.as_ref()
            .and_then(|j| j.get(key))
            .and_then(|v| v.as_str())
            .map(str::trim)
    };
    let path = |key: &str| {
        text(key)
            .map(|v| v.replace('\\', "/").trim_matches('/').to_string())
            .filter(|v| !v.is_empty())
    };
    let obsidian = |value: Option<String>| value.map(|v| (v, DAILY_JSON));
    let nixe = |value: Option<String>| value.map(|v| (v, config::SOURCE));
    DailyNotesSourced {
        folder: nixe(config.daily_folder()).or_else(|| obsidian(path("folder"))),
        format: nixe(config.daily_format())
            .or_else(|| obsidian(text("format").filter(|v| !v.is_empty()).map(str::to_string))),
        template: nixe(config.daily_template()).or_else(|| obsidian(path("template"))),
    }
}

pub fn daily_notes_config(root: &Path) -> DailyNotesConfig {
    let sourced = daily_notes_sourced(root);
    DailyNotesConfig {
        folder: sourced.folder.map(|s| s.0),
        format: sourced.format.map(|s| s.0),
        template: sourced.template.map(|s| s.0),
    }
}

pub(crate) fn canonical_root(root: &Path) -> Result<PathBuf, String> {
    dunce::canonicalize(root).map_err(|e| format!("{}: {e}", root.display()))
}

fn plain_name(path: &Path) -> Result<&std::ffi::OsStr, String> {
    path.file_name()
        .filter(|n| *n != "." && *n != "..")
        .ok_or_else(|| format!("not a path of the vault: {}", path.display()))
}

/// The canonical form of `path` (which need not exist) when it lies strictly below `root`.
/// The existing part is canonicalized, so symlinks are resolved before the check; `..` is refused.
pub(crate) fn confined(root: &Path, path: &Path) -> Result<PathBuf, String> {
    let root = canonical_root(root)?;
    if path.components().any(|c| c == Component::ParentDir) {
        return Err(format!("outside the vault: {}", path.display()));
    }
    let mut existing = path;
    let mut missing = Vec::new();
    while fs::symlink_metadata(existing).is_err() {
        missing.push(plain_name(existing)?);
        existing = existing
            .parent()
            .ok_or_else(|| format!("outside the vault: {}", path.display()))?;
    }
    let mut resolved =
        dunce::canonicalize(existing).map_err(|e| format!("{}: {e}", existing.display()))?;
    for name in missing.into_iter().rev() {
        resolved.push(name);
    }
    if resolved == root || !resolved.starts_with(&root) {
        return Err(format!("outside the vault: {}", path.display()));
    }
    Ok(resolved)
}

/// Like `confined`, but the last component is not followed when it is a symlink: the link itself
/// is the subject of a rename or trash, not what it points to.
fn confined_entry(root: &Path, path: &Path) -> Result<PathBuf, String> {
    let name = plain_name(path)?;
    let parent = path
        .parent()
        .ok_or_else(|| format!("outside the vault: {}", path.display()))?;
    let parent = confined_or_root(root, parent)?;
    let entry = parent.join(name);
    if fs::symlink_metadata(&entry).is_err() {
        return Err(format!("{}: no such file or folder", path.display()));
    }
    Ok(entry)
}

pub(crate) fn confined_or_root(root: &Path, path: &Path) -> Result<PathBuf, String> {
    let canon_root = canonical_root(root)?;
    match dunce::canonicalize(path) {
        Ok(p) if p == canon_root => Ok(p),
        _ => confined(root, path),
    }
}

/// The text of the regular file `path` (invalid UTF-8 replaced).
pub fn read_file(root: &Path, path: &Path) -> Result<String, String> {
    let target = confined(root, path)?;
    let fail = |e: &dyn std::fmt::Display| format!("{}: {e}", path.display());
    // A pipe or a device would block the read.
    if !fs::metadata(&target).map_err(|e| fail(&e))?.is_file() {
        return Err(fail(&"not a regular file"));
    }
    let bytes = fs::read(&target).map_err(|e| fail(&e))?;
    Ok(String::from_utf8_lossy(&bytes).into_owned())
}

/// Creates the empty file `path`; its folder must exist. Never overwrites.
pub fn create_file(root: &Path, path: &Path) -> Result<(), String> {
    let name = plain_name(path)?;
    let parent = path
        .parent()
        .ok_or_else(|| format!("outside the vault: {}", path.display()))?;
    let target = confined_or_root(root, parent)?.join(name);
    if !target.starts_with(canonical_root(root)?) {
        return Err(format!("outside the vault: {}", path.display()));
    }
    fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&target)
        .map(|_| ())
        .map_err(|e| format!("{}: {e}", path.display()))
}

/// Creates the folder `path` and its missing parents.
pub fn create_dir(root: &Path, path: &Path) -> Result<(), String> {
    let target = confined(root, path)?;
    fs::create_dir_all(&target).map_err(|e| format!("{}: {e}", path.display()))
}

/// Moves `from` to `to` inside the vault; refuses to replace anything.
pub fn rename_path(root: &Path, from: &Path, to: &Path) -> Result<(), String> {
    let from_abs = confined_entry(root, from)?;
    let to_name = plain_name(to)?;
    let to_parent = to
        .parent()
        .ok_or_else(|| format!("outside the vault: {}", to.display()))?;
    let to_abs = confined_or_root(root, to_parent)?.join(to_name);
    if !to_abs.starts_with(canonical_root(root)?) {
        return Err(format!("outside the vault: {}", to.display()));
    }
    if from_abs == to_abs {
        return Ok(());
    }
    if to_abs.starts_with(&from_abs) {
        return Err(format!(
            "cannot move a folder into itself: {}",
            from.display()
        ));
    }
    // A case-only rename on a case-insensitive file system names the same entry.
    let same_entry = fs::symlink_metadata(&to_abs).is_ok()
        && dunce::canonicalize(&to_abs).ok() == dunce::canonicalize(&from_abs).ok();
    if fs::symlink_metadata(&to_abs).is_ok() && !same_entry {
        return Err(format!("already exists: {}", to.display()));
    }
    fs::rename(&from_abs, &to_abs).map_err(|e| format!("{}: {e}", from.display()))
}

/// Whether anything is at `path`, hidden files and folders without notes included.
pub fn entry_exists(path: &Path) -> bool {
    fs::symlink_metadata(path).is_ok()
}

/// Moves `path` into `.trash/` at the vault root (Obsidian's default); a taken name gets a
/// number. Returns the new location.
pub fn trash_path(root: &Path, path: &Path) -> Result<PathBuf, String> {
    let canon_root = canonical_root(root)?;
    let entry = confined_entry(root, path)?;
    let trash = canon_root.join(".trash");
    if entry == trash || entry.starts_with(&trash) {
        return Err(format!("already in the trash: {}", path.display()));
    }
    let name = plain_name(&entry)?.to_string_lossy().into_owned();
    fs::create_dir_all(&trash).map_err(|e| format!("{}: {e}", trash.display()))?;
    let (stem, ext) = match name.rfind('.').filter(|i| *i > 0) {
        Some(i) => (&name[..i], &name[i..]),
        None => (name.as_str(), ""),
    };
    let mut dest = trash.join(&name);
    let mut n = 1;
    while fs::symlink_metadata(&dest).is_ok() {
        n += 1;
        dest = trash.join(format!("{stem} {n}{ext}"));
    }
    fs::rename(&entry, &dest).map_err(|e| format!("{}: {e}", path.display()))?;
    Ok(dest)
}

#[cfg(test)]
mod tests;
