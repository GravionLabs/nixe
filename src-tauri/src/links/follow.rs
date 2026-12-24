//! The archive files of a link note that the file tree renames or moves (#1839): they go along,
//! and since Git ignores them the operation commit lists them for Undo.

use std::collections::HashSet;
use std::fs;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

use super::cards::archive_path;
use super::ARCHIVE_DIR;
use crate::vault::{frontmatter, meta::split_frontmatter};

/// Trailer of an operation commit that names an archive file that followed a note (#1839).
const ARCHIVE_TRAILER: &str = "Nixe-Archive: ";

/// An archive file that followed its note in the file tree, both paths relative to the vault. The
/// files are ignored by Git, so the operation commit lists them for Undo.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ArchiveStep {
    pub from: String,
    pub to: String,
    /// Another note uses the file: it stayed, and `to` is a copy.
    #[serde(default)]
    pub copy: bool,
    /// The file moved with its folder: Undo removes the folders it leaves empty.
    #[serde(default)]
    pub folder: bool,
}

pub(super) fn folder_of(path: &str) -> &str {
    path.rsplit_once('/').map_or("", |(dir, _)| dir)
}

pub(super) fn stem_of(path: &str) -> &str {
    let name = path.rsplit_once('/').map_or(path, |(_, name)| name);
    name.strip_suffix(".md").unwrap_or(name)
}

pub(super) fn join(folder: &str, name: &str) -> String {
    if folder.is_empty() {
        name.to_string()
    } else {
        format!("{folder}/{name}")
    }
}

/// What follows the note stem in an archive file name as the note lists it: `png`, or
/// `file.png` for a file that is the page itself (a clipped image).
pub(super) fn suffix_of(file: &str) -> Option<String> {
    let path = Path::new(file);
    let extension = path.extension().and_then(|e| e.to_str())?;
    let is_file = path
        .file_stem()
        .and_then(|s| s.to_str())
        .is_some_and(|s| s.ends_with(".file"));
    Some(if is_file {
        format!("file.{extension}")
    } else {
        extension.to_string()
    })
}

/// The archive folder next to the note, created, and ignored by Git before the first file.
pub(super) fn archive_dir(root: &Path, note_path: &Path) -> Result<PathBuf, String> {
    let dir = note_path.parent().ok_or("the note has no folder")?;
    let archive_dir = dir.join(ARCHIVE_DIR);
    let rel = archive_dir
        .strip_prefix(root)
        .map_err(|_| "the archive folder is outside the vault".to_string())?;
    let rel = rel.to_string_lossy().replace('\\', "/");
    crate::git::gitignore_ensure(root, &rel)?;
    // A committed link must not lead the copies out of the vault.
    crate::write::create_parents_in_root(root, &archive_dir.join("copy"))
        .map_err(|e| format!("{rel}: {e}"))?;
    Ok(archive_dir)
}

/// The `archive` list of the note `path` when it is a link note, else nothing.
fn link_archive(root: &Path, path: &str) -> Vec<String> {
    let Ok(text) = fs::read_to_string(root.join(path)) else {
        return Vec::new();
    };
    let text = text.strip_prefix('\u{feff}').unwrap_or(&text);
    let Some((yaml, _)) = split_frontmatter(text) else {
        return Vec::new();
    };
    let Ok(map) = serde_yaml_ng::from_str::<serde_yaml_ng::Mapping>(yaml) else {
        return Vec::new();
    };
    if map.get("type").and_then(|v| v.as_str()) != Some("link") {
        return Vec::new();
    }
    map.get("archive")
        .and_then(|v| v.as_sequence())
        .map(|list| {
            list.iter()
                .filter_map(|v| v.as_str().map(str::to_string))
                .collect()
        })
        .unwrap_or_default()
}

/// Whether the note `from` is a link note with an archive file on this device.
pub fn has_archive(root: &Path, from: &str) -> bool {
    link_archive(root, from)
        .iter()
        .any(|file| archive_path(root, from, file).is_ok())
}

/// The archive files, lower case, that the link notes of `folder` other than `but` use.
fn used_by_others(root: &Path, folder: &str, but: &str) -> HashSet<String> {
    let Ok(entries) = fs::read_dir(root.join(folder)) else {
        return HashSet::new();
    };
    entries
        .filter_map(Result::ok)
        .filter_map(|entry| entry.file_name().into_string().ok())
        .filter(|name| name.to_lowercase().ends_with(".md"))
        .map(|name| join(folder, &name))
        .filter(|path| path != but)
        .flat_map(|path| link_archive(root, &path))
        .map(|file| file.to_lowercase())
        .collect()
}

/// Writes the `archive` list into the frontmatter of the note `path`.
pub(in crate::links) fn write_archive(
    root: &Path,
    path: &str,
    files: &[String],
) -> Result<(), String> {
    let file = root.join(path);
    let text = fs::read_to_string(&file).map_err(|e| format!("{path}: {e}"))?;
    let list = serde_json::Value::Array(
        files
            .iter()
            .map(|f| serde_json::Value::String(f.clone()))
            .collect(),
    );
    let next = frontmatter::set_property(&text, "archive", &list)?;
    crate::write::write_text_file(root, &file, &next)
}

/// Brings the archive files of the link note that the file tree moved from `from` to `to` along
/// and updates its `archive` list. A file that another note uses is copied, and a name that is
/// taken gets ` 2`, ` 3`, …. Any other file is left alone. What could not follow is logged and
/// keeps its entry.
pub fn follow_note(root: &Path, from: &str, to: &str) -> Vec<ArchiveStep> {
    let is_note = |p: &str| p.to_lowercase().ends_with(".md");
    let files = link_archive(root, to);
    if !is_note(to) || !files.iter().any(|f| archive_path(root, from, f).is_ok()) {
        return Vec::new();
    }
    let shared = used_by_others(root, folder_of(from), to);
    let dir = dunce::canonicalize(root)
        .map_err(|e| e.to_string())
        .and_then(|root| archive_dir(&root, &root.join(to)));
    let dir = match dir {
        Ok(dir) => dir,
        Err(why) => {
            log::warn!("the archive of {from} could not follow: {why}");
            return Vec::new();
        }
    };
    let mut steps = Vec::new();
    let entries: Vec<String> = files
        .iter()
        .map(|file| {
            if archive_path(root, from, file).is_err() {
                return file.clone();
            }
            let copy = shared.contains(&file.to_lowercase());
            match follow_file(root, &dir, from, to, file, copy) {
                Ok(Some((entry, step))) => {
                    steps.push(step);
                    entry
                }
                Ok(None) => file.clone(),
                Err(why) => {
                    log::warn!("the archive of {from} could not follow: {why}");
                    file.clone()
                }
            }
        })
        .collect();
    if entries != files {
        if let Err(why) = write_archive(root, to, &entries) {
            log::warn!("the archive of {from} could not follow: {why}");
            undo_follow(root, &steps);
            return Vec::new();
        }
    }
    steps
}

/// One file of [`follow_note`]: its new entry and the step, `None` when it stays where it is.
fn follow_file(
    root: &Path,
    dir: &Path,
    from: &str,
    to: &str,
    file: &str,
    copy: bool,
) -> Result<Option<(String, ArchiveStep)>, String> {
    let suffix = suffix_of(file).ok_or_else(|| format!("{file}: no extension"))?;
    let source = root.join(folder_of(from)).join(file);
    let current = dunce::canonicalize(&source).map_err(|e| format!("{file}: {e}"))?;
    let stem = stem_of(to);
    let name = std::iter::once(format!("{stem}.{suffix}"))
        .chain((2..1000).map(|n| format!("{stem} {n}.{suffix}")))
        .find(|name| {
            let dest = dir.join(name);
            fs::symlink_metadata(&dest).is_err()
                || dunce::canonicalize(&dest).is_ok_and(|p| p == current)
        })
        .ok_or_else(|| format!("{file}: no free name"))?;
    let entry = format!("{ARCHIVE_DIR}/{name}");
    let step = ArchiveStep {
        from: join(folder_of(from), file),
        to: join(folder_of(to), &entry),
        copy,
        folder: false,
    };
    let dest = dir.join(&name);
    // The same file under the same name: the note stayed in its folder under its name.
    if step.from == step.to || (copy && fs::symlink_metadata(&dest).is_ok()) {
        return Ok(None);
    }
    let done = if copy {
        fs::copy(&source, &dest).map(|_| ())
    } else {
        fs::rename(&source, &dest)
    };
    done.map_err(|e| format!("{file}: {e}"))?;
    Ok(Some((entry, step)))
}

/// The archive files below the folder `from`, which is about to move to `to` with them. Links are
/// not followed.
pub fn folder_steps(root: &Path, from: &str, to: &str) -> Vec<ArchiveStep> {
    let mut steps = Vec::new();
    let mut folders = vec![String::new()];
    while let Some(below) = folders.pop() {
        let Ok(entries) = fs::read_dir(root.join(from).join(&below)) else {
            continue;
        };
        let archive = below.rsplit('/').next() == Some(ARCHIVE_DIR);
        for entry in entries.filter_map(Result::ok) {
            let Ok(kind) = entry.file_type() else {
                continue;
            };
            let name = entry.file_name().to_string_lossy().into_owned();
            let inner = join(&below, &name);
            if kind.is_dir() {
                folders.push(inner);
            } else if archive && kind.is_file() {
                steps.push(ArchiveStep {
                    from: join(from, &inner),
                    to: join(to, &inner),
                    copy: false,
                    folder: true,
                });
            }
        }
    }
    steps
}

/// The lines of an operation commit that record `steps`; empty without any.
pub fn step_trailers(steps: &[ArchiveStep]) -> String {
    steps
        .iter()
        .filter_map(|step| serde_json::to_string(step).ok())
        .map(|json| format!("\n{ARCHIVE_TRAILER}{json}"))
        .collect()
}

/// The steps that the message of an operation commit records.
pub fn steps_of(message: &str) -> Vec<ArchiveStep> {
    message
        .lines()
        .filter_map(|line| line.strip_prefix(ARCHIVE_TRAILER))
        .filter_map(|json| serde_json::from_str(json).ok())
        .collect()
}

/// Takes `steps` back. Nothing is overwritten, and only files in an `.archive/` folder inside the
/// vault are touched: a commit message may come from a remote.
pub fn undo_follow(root: &Path, steps: &[ArchiveStep]) {
    let archive_file = |path: &str| {
        let parts: Vec<&str> = path.split('/').collect();
        parts.len() >= 2
            && parts[parts.len() - 2] == ARCHIVE_DIR
            && parts.iter().all(|p| {
                !matches!(*p, "" | "." | ".." | ".git" | ".trash") && !p.contains(['\\', ':'])
            })
    };
    for step in steps.iter().rev() {
        if !archive_file(&step.from) || !archive_file(&step.to) {
            continue;
        }
        let (old, new) = (root.join(&step.from), root.join(&step.to));
        if !fs::symlink_metadata(&new).is_ok_and(|m| m.is_file()) {
            continue;
        }
        let same = || matches!((fs::read(&old), fs::read(&new)), (Ok(a), Ok(b)) if a == b);
        // After a case-only rename on a case-insensitive file system both paths name the one
        // file: it gets its name back and is never removed.
        let one_file = dunce::canonicalize(&old)
            .is_ok_and(|p| dunce::canonicalize(&new).is_ok_and(|q| p == q));
        // A copy, or a file that Git tracks and the revert has put back.
        let result = if !one_file && (step.copy || fs::symlink_metadata(&old).is_ok()) {
            if same() {
                crate::write::create_parents_in_root(root, &new)
                    .and_then(|_| fs::remove_file(&new))
                    .map_err(|e| e.to_string())
            } else {
                Ok(())
            }
        } else {
            crate::write::create_parents_in_root(root, &old)
                .map_err(|e| e.to_string())
                .and_then(|_| crate::fileops::rename_path(root, &new, &old).map_err(String::from))
        };
        if let Err(why) = result {
            log::warn!("the archive file {} stayed: {why}", step.to);
        }
        // The folders that only held the file; `remove_dir` keeps one that is in use.
        let mut dir = new.parent();
        while let Some(d) = dir.filter(|d| *d != root) {
            if fs::remove_dir(d).is_err() || !step.folder {
                break;
            }
            dir = d.parent();
        }
    }
}
