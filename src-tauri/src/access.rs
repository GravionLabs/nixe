//! What the webview may touch. The core decides, never the webview: a folder or a file is open to
//! the commands of the app only when the user chose it, that is
//!
//! - picked in a native dialog or dropped on the window (Tauri records both in the asset scope,
//!   which this module observes),
//! - given on the command line or by a file association,
//! - confirmed in a native question that the core asks.
//!
//! The grants are kept in `access.json` of the app data directory, which no command writes on
//! behalf of the webview. Workspace roots, settings and recent lists, which the webview can write,
//! grant nothing. See `docs/backend/access.md`.

use std::collections::{BTreeSet, HashMap};
use std::fs;
use std::path::{Component, Path, PathBuf};
use std::sync::{Mutex, MutexGuard, OnceLock};

use serde::{Deserialize, Serialize};

use crate::command_error::{CommandError, ErrorCode};

/// File of the grants inside the app data directory.
const FILE: &str = "access.json";

/// The file no vault operation may move, trash or replace, set once by the running app.
static PROTECTED: OnceLock<PathBuf> = OnceLock::new();

/// Whether `entry` is or holds the file of the grants.
pub(crate) fn holds_grants(entry: &Path) -> bool {
    PROTECTED.get().is_some_and(|file| file.starts_with(entry))
}

/// Notes: the files around a single granted note are readable along with it.
const NOTE_EXTENSIONS: &[&str] = &["md", "markdown", "mdown", "mkd", "txt"];

/// What a note may show or link to next to it, without the user adding the folder.
pub(crate) const DOCUMENT_EXTENSIONS: &[&str] = &[
    "md", "markdown", "mdown", "mkd", "txt", "base", "canvas", "csv", "png", "jpg", "jpeg", "gif",
    "webp", "svg", "avif", "bmp", "ico", "heic", "tif", "tiff", "pdf", "epub", "doc", "docx",
    "xls", "xlsx", "ppt", "pptx", "odt", "ods", "odp", "rtf", "mp3", "m4a", "wav", "ogg", "flac",
    "mp4", "mov", "webm", "mkv",
];

pub(crate) fn has_extension(path: &Path, list: &[&str]) -> bool {
    path.extension()
        .and_then(|e| e.to_str())
        .is_some_and(|e| list.iter().any(|l| l.eq_ignore_ascii_case(e)))
}

/// The share and path of a UNC name with forward slashes (`//host/share/x`), also for the
/// `\\?\UNC\` form; a device name (`\\.\`) is one too. `None` for any other path.
fn unc_key(path: &Path) -> Option<String> {
    let text = path.to_string_lossy().replace('\\', "/");
    if let Some(rest) = text
        .strip_prefix("//?/")
        .or_else(|| text.strip_prefix("//./"))
    {
        if let Some(share) = rest.strip_prefix("UNC/") {
            return Some(format!("//{share}"));
        }
        // `\\?\C:\…` is a disk.
        let disk = text.starts_with("//?/") && rest.as_bytes().get(1) == Some(&b':');
        return (!disk).then(|| text.clone());
    }
    text.starts_with("//").then_some(text)
}

/// The topmost folder of the `.order` chain of an Azure DevOps wiki at or above `dir`, else `dir`.
/// Its pages and `.attachments/` are linked from the root of the wiki.
fn wiki_top(dir: &Path) -> &Path {
    let mut top = None;
    for folder in dir.ancestors() {
        if folder.join(".order").is_file() {
            top = Some(folder);
        } else if top.is_some() {
            break;
        }
        if folder.join(".git").exists() {
            break;
        }
    }
    top.unwrap_or(dir)
}

/// A document below `base` that is not inside a hidden folder (`.attachments` of a wiki is one
/// that notes show).
fn document_below(base: &Path, path: &Path) -> bool {
    let Ok(rest) = path.strip_prefix(base) else {
        return false;
    };
    has_extension(path, DOCUMENT_EXTENSIONS)
        && rest.components().all(|part| {
            let name = part.as_os_str().to_string_lossy();
            !name.starts_with('.') || name == ".attachments"
        })
}

/// What is kept across starts.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub(crate) struct Grants {
    #[serde(default)]
    pub folders: BTreeSet<PathBuf>,
    #[serde(default)]
    pub files: BTreeSet<PathBuf>,
    /// The terminal was confirmed to be on; the setting of the webview does not count.
    #[serde(default)]
    pub terminal: bool,
}

#[derive(Default)]
struct Inner {
    stored: Grants,
    /// Where the grants are kept; `None` until the app loads them (and in tests).
    file: Option<PathBuf>,
    /// Folders of this run only (`nixe export`).
    session: BTreeSet<PathBuf>,
    /// Files of `nixe export --out`.
    outputs: BTreeSet<PathBuf>,
    /// Folders the user said no to in this run: not asked again.
    declined: BTreeSet<PathBuf>,
    /// Paths the core itself is adding to the asset scope: their events grant nothing.
    own_allows: HashMap<PathBuf, usize>,
}

#[derive(Default)]
pub(crate) struct Access {
    inner: Mutex<Inner>,
}

/// The canonical form of an absolute `path`, which need not exist: symlinks of the existing part
/// are resolved, and `..` below a missing part is refused.
fn canonical(path: &Path) -> Option<PathBuf> {
    if !path.is_absolute() {
        return None;
    }
    let mut existing = path;
    let mut missing = Vec::new();
    while fs::symlink_metadata(existing).is_err() {
        if matches!(
            existing.components().next_back(),
            Some(Component::ParentDir)
        ) {
            return None;
        }
        missing.push(existing.file_name()?);
        existing = existing.parent()?;
    }
    let mut real = dunce::canonicalize(existing).ok()?;
    real.extend(missing.into_iter().rev());
    Some(real)
}

fn refused(path: &Path) -> CommandError {
    CommandError::coded(
        ErrorCode::NotChosen,
        format!(
            "not in a folder or file that was chosen: {}",
            path.display()
        ),
    )
    .with("path", &path.to_string_lossy())
}

impl Access {
    fn lock(&self) -> MutexGuard<'_, Inner> {
        self.inner
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
    }

    /// Reads the grants kept in `data_dir`. Only when there is no file yet, `first` gives what a
    /// version without grants had already opened, and the file is written at once, so that
    /// nothing the webview writes later is ever taken over.
    pub(crate) fn load(&self, data_dir: &Path, first: impl FnOnce() -> Grants) {
        let file = data_dir.join(FILE);
        let stored = match fs::read_to_string(&file) {
            Ok(text) => serde_json::from_str(&text).unwrap_or_default(),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => first(),
            Err(e) => {
                log::warn!("{}: {e}", file.display());
                Grants::default()
            }
        };
        let mut inner = self.lock();
        inner.stored.folders.extend(stored.folders);
        inner.stored.files.extend(stored.files);
        inner.stored.terminal |= stored.terminal;
        inner.file = Some(file.clone());
        save(&inner);
        drop(inner);
        if let Some(real) = canonical(&file) {
            let _ = PROTECTED.set(real);
        }
    }

    pub(crate) fn grants(&self) -> Grants {
        self.lock().stored.clone()
    }

    /// Records the folder or file at `path` as chosen by the user.
    pub(crate) fn grant(&self, path: &Path) {
        let Some(real) = canonical(path) else {
            return;
        };
        let mut inner = self.lock();
        let new = if real.is_dir() {
            inner.declined.remove(&real);
            inner.stored.folders.insert(real)
        } else {
            inner.stored.files.insert(real)
        };
        if new {
            save(&inner);
        }
    }

    /// Opens the folder `path` for this run only.
    pub(crate) fn grant_session_folder(&self, path: &Path) {
        if let Some(real) = canonical(path) {
            self.lock().session.insert(real);
        }
    }

    /// The file an export of the command line writes.
    pub(crate) fn grant_output(&self, path: &Path) {
        if let Some(real) = canonical(path) {
            self.lock().outputs.insert(real);
        }
    }

    /// The canonical form of `path`. A UNC path is not even looked at (that already logs in to its
    /// server) unless it lies in a share the user chose.
    fn resolve(&self, path: &Path) -> Option<PathBuf> {
        if !self.may_probe(path) {
            return None;
        }
        canonical(path)
    }

    /// Whether `path` may be asked about at all (exists, is a folder).
    pub(crate) fn may_probe(&self, path: &Path) -> bool {
        let Some(key) = unc_key(path) else {
            return true;
        };
        if key.split('/').any(|part| part == "..") {
            return false;
        }
        let inner = self.lock();
        inner
            .stored
            .folders
            .iter()
            .chain(&inner.stored.files)
            .filter_map(|chosen| unc_key(chosen))
            .any(|chosen| Path::new(&key).starts_with(chosen))
    }

    fn in_folders(inner: &Inner, real: &Path) -> bool {
        (inner.stored.folders.iter().chain(&inner.session)).any(|folder| real.starts_with(folder))
    }

    /// Whether `path` is a chosen folder or lies in one.
    pub(crate) fn covers_folder(&self, path: &Path) -> bool {
        self.resolve(path)
            .is_some_and(|real| Self::in_folders(&self.lock(), &real))
    }

    /// The canonical path of the folder `path`, which lies in a chosen folder.
    pub(crate) fn folder(&self, path: &Path) -> Result<PathBuf, CommandError> {
        let real = self.resolve(path).ok_or_else(|| refused(path))?;
        if Self::in_folders(&self.lock(), &real) {
            Ok(real)
        } else {
            Err(refused(path))
        }
    }

    /// The canonical path of the file or folder `path` when the webview may read it: in a chosen
    /// folder, a chosen file, or a document next to a chosen note.
    pub(crate) fn readable(&self, path: &Path) -> Result<PathBuf, CommandError> {
        let real = self.resolve(path).ok_or_else(|| refused(path))?;
        let inner = self.lock();
        let beside = || {
            let notes = inner
                .stored
                .files
                .iter()
                .filter(|file| has_extension(file, NOTE_EXTENSIONS))
                .filter_map(|file| file.parent());
            let folders = inner.stored.folders.iter().map(PathBuf::as_path);
            notes
                .chain(folders)
                .any(|dir| document_below(wiki_top(dir), &real))
        };
        if Self::in_folders(&inner, &real) || inner.stored.files.contains(&real) || beside() {
            Ok(real)
        } else {
            Err(refused(path))
        }
    }

    /// Whether an HTML export may be written to `path`: the file of `nixe export --out`, or a file
    /// the user chose by name (a save dialog) that is an HTML file or does not exist yet.
    pub(crate) fn may_export_to(&self, path: &Path) -> Result<(), CommandError> {
        let real = self.resolve(path).ok_or_else(|| refused(path))?;
        let inner = self.lock();
        let html = has_extension(&real, &["html", "htm"])
            || (real.extension().is_none() && !real.exists());
        if inner.outputs.contains(&real) || (html && inner.stored.files.contains(&real)) {
            Ok(())
        } else {
            Err(refused(path))
        }
    }

    /// Whether `path` is the file of `nixe export --out`.
    pub(crate) fn is_output(&self, path: &Path) -> bool {
        self.resolve(path)
            .is_some_and(|real| self.lock().outputs.contains(&real))
    }

    pub(crate) fn terminal_enabled(&self) -> bool {
        self.lock().stored.terminal
    }

    pub(crate) fn set_terminal(&self, enabled: bool) {
        let mut inner = self.lock();
        inner.stored.terminal = enabled;
        save(&inner);
    }

    pub(crate) fn decline(&self, path: &Path) {
        if let Some(real) = canonical(path) {
            self.lock().declined.insert(real);
        }
    }

    pub(crate) fn was_declined(&self, path: &Path) -> bool {
        canonical(path).is_some_and(|real| self.lock().declined.contains(&real))
    }

    /// Marks `path` as added to the asset scope by the core itself.
    pub(crate) fn expect_own_allow(&self, path: &Path) {
        *self
            .lock()
            .own_allows
            .entry(path.to_path_buf())
            .or_default() += 1;
    }

    /// The asset scope allowed `path`. True when the user chose it (dialog or drop), which grants
    /// it; false for an allow of the core itself.
    pub(crate) fn observed(&self, path: &Path) -> bool {
        {
            let mut inner = self.lock();
            if let Some(count) = inner.own_allows.get_mut(path) {
                *count -= 1;
                if *count == 0 {
                    inner.own_allows.remove(path);
                }
                return false;
            }
        }
        self.grant(path);
        true
    }
}

/// The folder whose images a chosen `path` shows: the folder itself or that of a note, up to the
/// root of its wiki. `None` for a file that is no note.
pub(crate) fn shown_folder(path: &Path) -> Option<PathBuf> {
    let real = canonical(path)?;
    let dir = if real.is_dir() {
        real.as_path()
    } else if has_extension(&real, NOTE_EXTENSIONS) {
        real.parent()?
    } else {
        return None;
    };
    Some(wiki_top(dir).to_path_buf())
}

fn save(inner: &Inner) {
    let Some(file) = &inner.file else {
        return;
    };
    let written = serde_json::to_string_pretty(&inner.stored)
        .map_err(std::io::Error::other)
        .and_then(|text| {
            if let Some(dir) = file.parent() {
                fs::create_dir_all(dir)?;
            }
            crate::write::write_atomic(file, text.as_bytes())
        });
    if let Err(e) = written {
        log::warn!("{}: {e}", file.display());
    }
}

/// What a version without grants had opened, from the text of its settings file: the last folder,
/// the recent vaults and the terminal setting. The whole disk and folders at or above the home
/// folder are not taken over; opening one asks.
pub(crate) fn from_settings(settings: Option<&str>, home: Option<&Path>) -> Grants {
    let Some(value) = settings.and_then(|t| serde_json::from_str::<serde_json::Value>(t).ok())
    else {
        return Grants::default();
    };
    let recent = value["recentVaults"].as_array().into_iter().flatten();
    let home = home.and_then(canonical);
    let folders = std::iter::once(&value["lastFolder"])
        .chain(recent)
        .filter_map(serde_json::Value::as_str)
        .map(Path::new)
        .filter(|path| unc_key(path).is_none())
        .filter_map(canonical)
        .filter(|real| real.is_dir() && real.parent().is_some())
        .filter(|real| !home.as_ref().is_some_and(|home| home.starts_with(real)))
        .collect();
    Grants {
        folders,
        files: BTreeSet::new(),
        terminal: value["terminalEnabled"].as_bool() == Some(true),
    }
}

#[cfg(test)]
mod tests;
