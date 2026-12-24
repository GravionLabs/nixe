//! What editing, moving and deleting a link note needs from the core (#682): the path the note
//! takes for a new title or collection, and keeping its archive files with it.

use crate::command_error::CommandError;
use std::collections::HashSet;
use std::fs;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use tauri::State;

use super::cards::archive_path;
use super::clip_impl::archive_dir;
use super::host_of;
use super::{note, ARCHIVE_DIR};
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

/// The archive folder of deleted link notes, below the vault root.
pub(super) const TRASH_ARCHIVE_DIR: &str = ".trash/.archive";

/// What moving the archive files did.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct ArchiveMove {
    /// The `archive` list of the note afterwards, in the order it came in.
    pub files: Vec<String>,
    /// Why a file stayed where it was.
    pub failed: Vec<String>,
}

/// What trashing the archive files of a deleted note did.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
pub struct ArchiveTrash {
    /// Each file that moved: its entry in the `archive` list of the note and its name in the trash.
    pub trashed: Vec<TrashedFile>,
    /// Why a file stayed where it was.
    pub failed: Vec<String>,
}

/// One archive file in `.trash/.archive/`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, serde::Deserialize)]
pub struct TrashedFile {
    /// The entry of the `archive` list of the note.
    pub file: String,
    /// The name below `.trash/.archive/`; a taken name got a number.
    pub name: String,
}

pub(super) fn folder_of(path: &str) -> &str {
    path.rsplit_once('/').map_or("", |(dir, _)| dir)
}

fn stem_of(path: &str) -> &str {
    let name = path.rsplit_once('/').map_or(path, |(_, name)| name);
    name.strip_suffix(".md").unwrap_or(name)
}

fn join(folder: &str, name: &str) -> String {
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

/// The vault-relative path the note `from` takes in `folder`: named after `title` (like a clip,
/// `url` gives the fallback) or, without a new title, as it is. ` 2`, ` 3`, … is appended while
/// another note or an archive file that is not one of `archive` has the name.
pub fn target_path(
    root: &Path,
    from: &str,
    folder: &str,
    title: Option<&str>,
    url: &str,
    archive: &[String],
) -> Result<String, String> {
    let folder = folder.replace('\\', "/");
    let folder = folder.trim_matches('/');
    let name = match title {
        Some(title) => note::file_name(title, &host_of(url)),
        None => format!("{}.md", stem_of(from)),
    };
    let stem = name.strip_suffix(".md").unwrap_or(&name);
    let dir = crate::cli_write::folder_path(root, folder).map_err(|e| match e {
        crate::cli::CliError::Usage(m) | crate::cli::CliError::Failed(m) => m,
    })?;
    let current = dunce::canonicalize(root.join(from)).map_err(|e| format!("{from}: {e}"))?;
    // The files the note has now are no obstacle: they move with it.
    let own: Vec<PathBuf> = archive
        .iter()
        .filter_map(|file| archive_path(root, from, file).ok())
        .collect();
    let is_free = |stem: &str| {
        let path = dir.join(format!("{stem}.md"));
        // The note itself, also under another case on a file system that ignores it.
        let note_free = fs::symlink_metadata(&path).is_err()
            || dunce::canonicalize(&path).is_ok_and(|p| p == current);
        note_free
            && [
                "html",
                "png",
                "pdf",
                "file.png",
                "file.jpg",
                "file.jpeg",
                "file.gif",
                "file.webp",
                "file.svg",
            ]
            .iter()
            .all(|suffix| {
                let file = dir.join(ARCHIVE_DIR).join(format!("{stem}.{suffix}"));
                fs::symlink_metadata(&file).is_err()
                    || dunce::canonicalize(&file).is_ok_and(|p| own.contains(&p))
            })
    };
    if join(folder, &name) == from {
        return Ok(from.to_string());
    }
    let free = std::iter::once(stem.to_string())
        .chain((2..1000).map(|n| format!("{stem} {n}")))
        .find(|stem| is_free(stem))
        .ok_or_else(|| format!("{name}: no free name in {folder}"))?;
    Ok(join(folder, &format!("{free}.md")))
}

/// Brings the archive files of the note that moved from `from` to `to` to the `.archive/` folder
/// of its new place, named after the note. A file that is not on this device keeps its entry.
pub fn move_archive(root: &Path, from: &str, to: &str, files: &[String]) -> ArchiveMove {
    let mut moved = ArchiveMove {
        files: Vec::new(),
        failed: Vec::new(),
    };
    for file in files {
        let mut entry = file.clone();
        if from != to && archive_path(root, from, file).is_ok() {
            match move_file(root, from, to, file) {
                Ok(name) => entry = name,
                Err(why) => moved.failed.push(why),
            }
        }
        moved.files.push(entry);
    }
    moved
}

fn move_file(root: &Path, from: &str, to: &str, file: &str) -> Result<String, String> {
    let suffix = suffix_of(file).ok_or_else(|| format!("{file}: no extension"))?;
    let name = format!("{}.{suffix}", stem_of(to));
    let source = root.join(folder_of(from)).join(file);
    let root = dunce::canonicalize(root).map_err(|e| format!("{}: {e}", root.display()))?;
    let dir = archive_dir(&root, &root.join(to))?;
    let dest = dir.join(&name);
    let same = dunce::canonicalize(&dest).ok() == dunce::canonicalize(&source).ok();
    if fs::symlink_metadata(&dest).is_ok() && !same {
        return Err(format!("{file}: {name} exists already"));
    }
    fs::rename(&source, &dest).map_err(|e| format!("{file}: {e}"))?;
    Ok(format!("{ARCHIVE_DIR}/{name}"))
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
pub(super) fn write_archive(root: &Path, path: &str, files: &[String]) -> Result<(), String> {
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
        // A copy, or a file that Git tracks and the revert has put back.
        let result = if step.copy || fs::symlink_metadata(&old).is_ok() {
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

/// Moves the archive files of the deleted note `note_path` to `.trash/.archive/`, which Git
/// ignores like the other archive folders. A file that is not on this device is left out; the
/// files that moved and the reasons why others stayed are returned.
pub fn trash_archive(root: &Path, note_path: &str, files: &[String]) -> ArchiveTrash {
    let found: Vec<&String> = files
        .iter()
        .filter(|file| archive_path(root, note_path, file).is_ok())
        .collect();
    if found.is_empty() {
        return ArchiveTrash::default();
    }
    let trash = root.join(TRASH_ARCHIVE_DIR);
    if let Err(why) = crate::git::gitignore_ensure(root, TRASH_ARCHIVE_DIR)
        .map_err(String::from)
        .and_then(|_| fs::create_dir_all(&trash).map_err(|e| format!("{TRASH_ARCHIVE_DIR}: {e}")))
    {
        return ArchiveTrash {
            failed: vec![why],
            ..ArchiveTrash::default()
        };
    }
    let mut result = ArchiveTrash::default();
    for file in found {
        let source = root.join(folder_of(note_path)).join(file);
        let name = file.rsplit('/').next().unwrap_or(file);
        let (stem, extension) = name.rsplit_once('.').unwrap_or((name, ""));
        let mut dest = trash.join(name);
        let mut n = 1;
        while fs::symlink_metadata(&dest).is_ok() {
            n += 1;
            dest = trash.join(format!("{stem} {n}.{extension}"));
        }
        match fs::rename(&source, &dest) {
            Ok(()) => result.trashed.push(TrashedFile {
                file: file.clone(),
                name: dest
                    .file_name()
                    .map_or_else(String::new, |n| n.to_string_lossy().into_owned()),
            }),
            Err(e) => result.failed.push(format!("{file}: {e}")),
        }
    }
    result
}

/// Puts the archive files that [`trash_archive`] moved back next to the note `note_path`, which
/// was restored. A file whose place is taken, or that is no longer in the trash, stays; the
/// reasons are returned.
pub fn restore_archive(root: &Path, note_path: &str, files: &[TrashedFile]) -> Vec<String> {
    let trash = root.join(TRASH_ARCHIVE_DIR);
    let mut failed = Vec::new();
    for TrashedFile { file, name } in files {
        // A name from the caller must stay below the trash and the folder of the note.
        let plain = |s: &str| !s.is_empty() && !s.split('/').any(|p| p.is_empty() || p == "..");
        if !plain(file) || !plain(name) || name.contains('/') {
            failed.push(format!("{file}: not an archive file"));
            continue;
        }
        let source = trash.join(name);
        let dest = root.join(folder_of(note_path)).join(file);
        let result = if fs::symlink_metadata(&dest).is_ok() {
            Err("exists already".to_string())
        } else {
            dest.parent()
                .map_or(Ok(()), fs::create_dir_all)
                .and_then(|()| fs::rename(&source, &dest))
                .map_err(|e| e.to_string())
        };
        if let Err(why) = result {
            failed.push(format!("{file}: {why}"));
        }
    }
    failed
}

/// [`target_path`] in the open vault.
#[tauri::command]
pub fn link_target(
    state: State<'_, crate::AppState>,
    from: String,
    folder: String,
    title: Option<String>,
    url: String,
    archive: Vec<String>,
) -> Result<String, CommandError> {
    let root = crate::commands::files::vault_root_of(&state)?;
    (target_path(&root, &from, &folder, title.as_deref(), &url, &archive))
        .map_err(CommandError::from)
}

/// [`trash_archive`] in the open vault.
#[tauri::command]
pub fn trash_link_archive(
    state: State<'_, crate::AppState>,
    note: String,
    files: Vec<String>,
) -> Result<ArchiveTrash, CommandError> {
    let root = crate::commands::files::vault_root_of(&state)?;
    Ok(trash_archive(&root, &note, &files))
}

/// [`restore_archive`] in the open vault.
#[tauri::command]
pub fn restore_link_archive(
    state: State<'_, crate::AppState>,
    note: String,
    files: Vec<TrashedFile>,
) -> Result<Vec<String>, CommandError> {
    let root = crate::commands::files::vault_root_of(&state)?;
    Ok(restore_archive(&root, &note, &files))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_file_that_is_the_page_keeps_its_file_marker_when_it_moves() {
        assert_eq!(
            suffix_of(".archive/Photo.file.png").as_deref(),
            Some("file.png")
        );
        assert_eq!(suffix_of(".archive/Photo.png").as_deref(), Some("png"));
        assert_eq!(suffix_of(".archive/Doc.pdf").as_deref(), Some("pdf"));
        assert_eq!(suffix_of(".archive/none"), None);
    }
    use crate::test_dir::TestDir;

    fn vault(files: &[&str]) -> TestDir {
        let root = TestDir::nested("nixe-link-manage-", "vault");
        for name in files {
            let path = root.join(name);
            fs::create_dir_all(path.parent().unwrap()).unwrap();
            fs::write(path, name).unwrap();
        }
        root
    }

    fn list(names: &[&str]) -> Vec<String> {
        names.iter().map(|n| n.to_string()).collect()
    }

    fn target(root: &Path, folder: &str, title: Option<&str>, archive: &[&str]) -> String {
        let url = "https://www.example.com/a";
        target_path(root, "Links/Old.md", folder, title, url, &list(archive)).unwrap()
    }

    #[test]
    fn a_new_title_names_the_note_like_a_clip() {
        let root = vault(&["Links/Old.md"]);
        assert_eq!(
            target(&root, "Links", Some("A: new/title"), &[]),
            "Links/A- new-title.md"
        );
        assert_eq!(
            target(&root, "Links", Some("..."), &[]),
            "Links/example.com.md"
        );
    }

    #[test]
    fn the_same_place_stays() {
        let root = vault(&["Links/Old.md"]);
        assert_eq!(target(&root, "Links", None, &[]), "Links/Old.md");
        assert_eq!(target(&root, "Links", Some("Old"), &[]), "Links/Old.md");
    }

    #[test]
    fn a_collection_keeps_the_name_and_creates_the_folder() {
        let root = vault(&["Links/Old.md"]);
        assert_eq!(target(&root, "Links/Sub", None, &[]), "Links/Sub/Old.md");
        assert!(root.join("Links/Sub").is_dir());
    }

    #[test]
    fn a_taken_name_gets_a_number() {
        let root = vault(&["Links/Old.md", "Links/New.md", "Links/.archive/New 2.png"]);
        assert_eq!(target(&root, "Links", Some("New"), &[]), "Links/New 3.md");
    }

    #[test]
    fn the_own_archive_files_do_not_take_the_name() {
        let root = vault(&["Links/Old.md", "Links/.archive/New.html"]);
        let own = [".archive/New.html"];
        assert_eq!(target(&root, "Links", Some("New"), &own), "Links/New.md");
        assert_eq!(target(&root, "Links", Some("New"), &[]), "Links/New 2.md");
    }

    #[test]
    fn refuses_a_folder_outside_the_vault_and_a_missing_note() {
        let root = vault(&["Links/Old.md"]);
        assert!(target_path(&root, "Links/Old.md", "../out", None, "", &[]).is_err());
        assert!(target_path(&root, "Links/No.md", "Links", None, "", &[]).is_err());
    }

    #[test]
    fn the_archive_follows_the_note_and_is_named_after_it() {
        let root = vault(&["Links/.archive/Old.html", "Links/.archive/Old.png"]);
        let files = list(&[".archive/Old.html", ".archive/Old.png", ".archive/Old.pdf"]);
        let moved = move_archive(&root, "Links/Old.md", "Links/Sub/New.md", &files);
        assert_eq!(
            moved.files,
            [".archive/New.html", ".archive/New.png", ".archive/Old.pdf"]
        );
        assert!(moved.failed.is_empty());
        assert!(root.join("Links/Sub/.archive/New.html").is_file());
        assert!(!root.join("Links/.archive/Old.png").exists());
        let ignored = fs::read_to_string(root.join(".gitignore")).unwrap();
        assert!(ignored.contains("Links/Sub/.archive/"));
    }

    #[test]
    fn an_archive_file_is_never_replaced() {
        let root = vault(&["Links/.archive/Old.html", "Links/.archive/New.html"]);
        let files = list(&[".archive/Old.html"]);
        let moved = move_archive(&root, "Links/Old.md", "Links/New.md", &files);
        assert_eq!(moved.files, files);
        assert_eq!(moved.failed.len(), 1);
        assert_eq!(
            fs::read_to_string(root.join("Links/.archive/New.html")).unwrap(),
            "Links/.archive/New.html"
        );
    }

    #[test]
    fn a_name_that_is_no_archive_file_is_not_touched() {
        let root = vault(&["Links/Other.md"]);
        let files = list(&["Other.md", "../Other.md"]);
        let moved = move_archive(&root, "Links/Old.md", "Links/Sub/New.md", &files);
        assert_eq!(moved.files, files);
        assert_eq!(
            trash_archive(&root, "Links/Old.md", &files),
            ArchiveTrash::default()
        );
        assert!(root.join("Links/Other.md").is_file());
    }

    #[test]
    fn deleting_moves_the_archive_to_the_trash_and_numbers_taken_names() {
        let root = vault(&["Links/.archive/Old.html", ".trash/.archive/Old.html"]);
        let files = list(&[".archive/Old.html", ".archive/missing.pdf"]);
        let trashed = trash_archive(&root, "Links/Old.md", &files);
        assert!(trashed.failed.is_empty());
        assert_eq!(
            trashed.trashed,
            vec![TrashedFile {
                file: ".archive/Old.html".into(),
                name: "Old 2.html".into()
            }]
        );
        assert!(!root.join("Links/.archive/Old.html").exists());
        assert_eq!(
            fs::read_to_string(root.join(".trash/.archive/Old 2.html")).unwrap(),
            "Links/.archive/Old.html"
        );
        let ignored = fs::read_to_string(root.join(".gitignore")).unwrap();
        assert!(ignored.contains(".trash/.archive/"));
    }

    #[test]
    fn restoring_puts_the_archive_files_back_and_never_replaces() {
        let root = vault(&["Links/.archive/Old.html", ".trash/.archive/Old.html"]);
        let files = list(&[".archive/Old.html"]);
        let trashed = trash_archive(&root, "Links/Old.md", &files);
        assert!(restore_archive(&root, "Links/Old.md", &trashed.trashed).is_empty());
        assert_eq!(
            fs::read_to_string(root.join("Links/.archive/Old.html")).unwrap(),
            "Links/.archive/Old.html"
        );
        assert!(!root.join(".trash/.archive/Old 2.html").exists());
        // The place is taken now: the file stays in the trash.
        fs::write(root.join("Links/.archive/Old.html"), "new").unwrap();
        fs::write(root.join(".trash/.archive/Old 2.html"), "trashed").unwrap();
        let again = [TrashedFile {
            file: ".archive/Old.html".into(),
            name: "Old 2.html".into(),
        }];
        assert_eq!(restore_archive(&root, "Links/Old.md", &again).len(), 1);
        assert_eq!(
            fs::read_to_string(root.join("Links/.archive/Old.html")).unwrap(),
            "new"
        );
    }

    #[test]
    fn restoring_refuses_names_that_leave_the_trash() {
        let root = vault(&["Links/Keep.md"]);
        let evil = [
            TrashedFile {
                file: ".archive/x.html".into(),
                name: "../../Links/Keep.md".into(),
            },
            TrashedFile {
                file: "../Keep.md".into(),
                name: "x.html".into(),
            },
        ];
        assert_eq!(restore_archive(&root, "Links/Old.md", &evil).len(), 2);
        assert!(root.join("Links/Keep.md").is_file());
    }
}
