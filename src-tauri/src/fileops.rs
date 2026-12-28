//! File operations of the sidebar (#69): create, rename and trash, all confined to the vault root.
//! Every path is checked after symlinks are resolved, so a link cannot lead out of the root.
//! Every error carries its code (`CommandError`, #1676): an I/O error by its kind
//! (`CommandError::io`), a refused path by its own code; a path in the text is never classified.

use std::fs;
use std::path::{Component, Path, PathBuf};

use serde::Serialize;

use crate::command_error::{CommandError, ErrorCode};
use crate::moment::Period;
use crate::vault::config::Config;

/// Where a new note goes: `newNotes.location` `current` of `.nixe/config.json` for the folder of
/// the current note, else `newNotes.folder` or the role `inbox`, else the vault root.
/// `.obsidian/app.json` is not read (ADR 0007).
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NewNoteLocation {
    /// `root`, `current` or `folder`.
    pub location: String,
    /// Vault-relative folder for `folder`, forward slashes; empty otherwise.
    pub folder: String,
}

pub fn new_note_location(root: &Path) -> NewNoteLocation {
    let config = Config::load(root);
    if config.new_note_location() == Some("current") {
        return NewNoteLocation {
            location: "current".into(),
            folder: String::new(),
        };
    }
    match config.new_note_folder() {
        Some(folder) => NewNoteLocation {
            location: "folder".into(),
            folder,
        },
        None => NewNoteLocation {
            location: "root".into(),
            folder: String::new(),
        },
    }
}

/// The template folder (`templates.folder` or the role `templates` of `.nixe/config.json`);
/// vault-relative with forward slashes. `None` when it sets none.
pub fn template_folder(root: &Path) -> Option<String> {
    Config::load(root).template_folder()
}

/// The Daily notes settings of `.nixe/config.json`; a key that is missing, empty or not a string
/// is `None`. Folder and template are vault-relative with forward slashes.
#[derive(Debug, Default, Clone, PartialEq, Eq, serde::Serialize)]
pub struct DailyNotesConfig {
    pub folder: Option<String>,
    pub format: Option<String>,
    pub template: Option<String>,
}

pub fn daily_notes_config(root: &Path) -> DailyNotesConfig {
    let config = Config::load(root);
    DailyNotesConfig {
        folder: config.daily_folder(),
        format: config.daily_format(),
        template: config.daily_template(),
    }
}

const WEEKLY_FORMAT: &str = "gggg-[W]ww";
const MONTHLY_FORMAT: &str = "YYYY-MM";

/// The `weekly` or `monthly` settings of `.nixe/config.json`, the same for `nixe` and the app; a
/// missing format is the default one.
pub fn periodic_notes_config(root: &Path, period: Period) -> DailyNotesConfig {
    let config = Config::load(root);
    let (folder, format, default, template) = match period {
        Period::Week => (
            config.weekly_folder(),
            config.weekly_format(),
            WEEKLY_FORMAT,
            config.weekly_template(),
        ),
        Period::Month => (
            config.monthly_folder(),
            config.monthly_format(),
            MONTHLY_FORMAT,
            config.monthly_template(),
        ),
    };
    DailyNotesConfig {
        folder,
        format: Some(format.unwrap_or_else(|| default.to_string())),
        template,
    }
}

/// The error `outside-vault`.
fn outside(path: &Path) -> CommandError {
    CommandError::coded(
        ErrorCode::OutsideVault,
        format!("outside the vault: {}", path.display()),
    )
}

pub(crate) fn canonical_root(root: &Path) -> Result<PathBuf, CommandError> {
    dunce::canonicalize(root).map_err(|e| CommandError::io(root, &e, ErrorCode::ReadFailed))
}

fn plain_name(path: &Path) -> Result<&std::ffi::OsStr, CommandError> {
    path.file_name()
        .filter(|n| *n != "." && *n != "..")
        .ok_or_else(|| {
            CommandError::coded(
                ErrorCode::OutsideVault,
                format!("not a path of the vault: {}", path.display()),
            )
        })
}

/// The canonical form of `path` (which need not exist) when it lies strictly below `root`.
/// The existing part is canonicalized, so symlinks are resolved before the check; `..` is refused.
pub(crate) fn confined(root: &Path, path: &Path) -> Result<PathBuf, CommandError> {
    let root = canonical_root(root)?;
    if path.components().any(|c| c == Component::ParentDir) {
        return Err(outside(path));
    }
    let mut existing = path;
    let mut missing = Vec::new();
    while fs::symlink_metadata(existing).is_err() {
        missing.push(plain_name(existing)?);
        existing = existing.parent().ok_or_else(|| outside(path))?;
    }
    let mut resolved = dunce::canonicalize(existing)
        .map_err(|e| CommandError::io(existing, &e, ErrorCode::ReadFailed))?;
    for name in missing.into_iter().rev() {
        resolved.push(name);
    }
    if resolved == root || !resolved.starts_with(&root) || crate::access::holds_grants(&resolved) {
        return Err(outside(path));
    }
    Ok(resolved)
}

/// Like `confined`, but the last component is not followed when it is a symlink: the link itself
/// is the subject of a rename or trash, not what it points to.
fn confined_entry(root: &Path, path: &Path) -> Result<PathBuf, CommandError> {
    let name = plain_name(path)?;
    let parent = path.parent().ok_or_else(|| outside(path))?;
    let parent = confined_or_root(root, parent)?;
    let entry = parent.join(name);
    if crate::access::holds_grants(&entry) {
        return Err(outside(path));
    }
    if fs::symlink_metadata(&entry).is_err() {
        return Err(CommandError::coded(
            ErrorCode::NotFound,
            format!("{}: no such file or folder", path.display()),
        ));
    }
    Ok(entry)
}

pub(crate) fn confined_or_root(root: &Path, path: &Path) -> Result<PathBuf, CommandError> {
    let canon_root = canonical_root(root)?;
    match dunce::canonicalize(path) {
        Ok(p) if p == canon_root => Ok(p),
        _ => confined(root, path),
    }
}

/// The text of the regular file `path` (invalid UTF-8 replaced).
pub fn read_file(root: &Path, path: &Path) -> Result<String, CommandError> {
    let target = confined(root, path)?;
    let fail = |e: std::io::Error| CommandError::io(path, &e, ErrorCode::ReadFailed);
    // A pipe or a device would block the read.
    if !fs::metadata(&target).map_err(fail)?.is_file() {
        return Err(CommandError::coded(
            ErrorCode::ReadFailed,
            format!("{}: not a regular file", path.display()),
        ));
    }
    let bytes = fs::read(&target).map_err(fail)?;
    Ok(String::from_utf8_lossy(&bytes).into_owned())
}

/// Creates the empty file `path`; its folder must exist. Never overwrites.
pub fn create_file(root: &Path, path: &Path) -> Result<(), CommandError> {
    let name = plain_name(path)?;
    let parent = path.parent().ok_or_else(|| outside(path))?;
    let target = confined_or_root(root, parent)?.join(name);
    if !target.starts_with(canonical_root(root)?) {
        return Err(outside(path));
    }
    fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&target)
        .map(|_| ())
        .map_err(|e| CommandError::io(path, &e, ErrorCode::WriteFailed))
}

/// Creates the folder `path` and its missing parents. The vault root itself is there already.
pub fn create_dir(root: &Path, path: &Path) -> Result<(), CommandError> {
    let target = confined_or_root(root, path)?;
    fs::create_dir_all(&target).map_err(|e| CommandError::io(path, &e, ErrorCode::WriteFailed))
}

/// Moves `from` to `to` inside the vault; refuses to replace anything.
pub fn rename_path(root: &Path, from: &Path, to: &Path) -> Result<(), CommandError> {
    let from_abs = confined_entry(root, from)?;
    let to_name = plain_name(to)?;
    let to_parent = to.parent().ok_or_else(|| outside(to))?;
    let to_abs = confined_or_root(root, to_parent)?.join(to_name);
    if !to_abs.starts_with(canonical_root(root)?) {
        return Err(outside(to));
    }
    if from_abs == to_abs {
        return Ok(());
    }
    if to_abs.starts_with(&from_abs) {
        return Err(CommandError::plain(format!(
            "cannot move a folder into itself: {}",
            from.display()
        )));
    }
    // A case-only rename on a case-insensitive file system names the same entry.
    let same_entry = fs::symlink_metadata(&to_abs).is_ok()
        && dunce::canonicalize(&to_abs).ok() == dunce::canonicalize(&from_abs).ok();
    if fs::symlink_metadata(&to_abs).is_ok() && !same_entry {
        let shown = to.display().to_string();
        return Err(CommandError::coded(
            ErrorCode::AlreadyExists,
            format!("already exists: {shown}"),
        )
        .with("path", &shown));
    }
    fs::rename(&from_abs, &to_abs).map_err(|e| CommandError::io(from, &e, ErrorCode::WriteFailed))
}

/// Whether anything is at `path`, hidden files and folders without notes included.
pub fn entry_exists(path: &Path) -> bool {
    fs::symlink_metadata(path).is_ok()
}

/// Moves `path` into `.trash/` at the vault root (Obsidian's default); a taken name gets a
/// number. Returns the new location.
pub fn trash_path(root: &Path, path: &Path) -> Result<PathBuf, CommandError> {
    let canon_root = canonical_root(root)?;
    let entry = confined_entry(root, path)?;
    let trash = canon_root.join(".trash");
    if entry == trash || entry.starts_with(&trash) {
        return Err(CommandError::plain(format!(
            "already in the trash: {}",
            path.display()
        )));
    }
    let name = plain_name(&entry)?.to_string_lossy().into_owned();
    fs::create_dir_all(&trash).map_err(|e| CommandError::io(&trash, &e, ErrorCode::WriteFailed))?;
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
    fs::rename(&entry, &dest).map_err(|e| CommandError::io(path, &e, ErrorCode::WriteFailed))?;
    Ok(dest)
}

#[cfg(test)]
mod tests;
