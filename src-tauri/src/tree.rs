//! Directory listing for the sidebar tree.

use std::path::{Path, PathBuf};

use globset::{Glob, GlobSet, GlobSetBuilder};
use serde::{Deserialize, Serialize};

const MARKDOWN_EXTENSIONS: &[&str] = &["md", "markdown", "mdown", "mkd", "mdx"];
/// Books the reader opens (ADR 0009) and PDFs the PDF tab opens (ADR 0013); they are listed next
/// to the notes.
const BOOK_EXTENSIONS: &[&str] = &["epub", "pdf"];
/// Bases (tables of the notes), listed next to the notes.
const BASE_EXTENSIONS: &[&str] = &["base"];
/// Images, listed in the inbox folder only.
const IMAGE_EXTENSIONS: &[&str] = &["jpg", "jpeg", "png", "gif", "webp", "heic"];
const SKIPPED_DIRS: &[&str] = &["node_modules", "target"];
/// Upper bound of directory entries inspected when checking whether the tree shows a folder;
/// beyond that the folder is simply shown.
const SCAN_BUDGET: usize = 2000;

#[derive(Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct DirEntry {
    pub name: String,
    pub path: String,
    pub is_dir: bool,
    /// Directory contains an Azure DevOps `.order` file.
    pub has_order: bool,
    /// Last modification in milliseconds since the Unix epoch; 0 when unknown.
    pub modified: u64,
}

/// The inbox folder of the open vault: `folder`, relative to the vault `root`.
#[derive(Debug, Deserialize)]
pub struct Inbox {
    pub root: PathBuf,
    pub folder: String,
}

fn modified_ms(path: &Path) -> u64 {
    std::fs::metadata(path)
        .and_then(|m| m.modified())
        .ok()
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map_or(0, |d| d.as_millis() as u64)
}

fn is_markdown(path: &Path) -> bool {
    path.extension()
        .and_then(|e| e.to_str())
        .is_some_and(|e| MARKDOWN_EXTENSIONS.contains(&e.to_ascii_lowercase().as_str()))
}

fn is_book(path: &Path) -> bool {
    path.extension()
        .and_then(|e| e.to_str())
        .is_some_and(|e| BOOK_EXTENSIONS.contains(&e.to_ascii_lowercase().as_str()))
}

fn is_base(path: &Path) -> bool {
    path.extension()
        .and_then(|e| e.to_str())
        .is_some_and(|e| BASE_EXTENSIONS.contains(&e.to_ascii_lowercase().as_str()))
}

fn is_image(path: &Path) -> bool {
    path.extension()
        .and_then(|e| e.to_str())
        .is_some_and(|e| IMAGE_EXTENSIONS.contains(&e.to_ascii_lowercase().as_str()))
}

/// A file the tree shows: a note, a book, a PDF or a base.
fn is_listed(path: &Path) -> bool {
    is_markdown(path) || is_book(path) || is_base(path)
}

/// The file name globs the tree hides, e.g. the instruction files of coding agents. A pattern that
/// is no valid glob is left out, so a typo never breaks the listing.
fn hidden_set(patterns: &[String]) -> GlobSet {
    let mut set = GlobSetBuilder::new();
    for glob in patterns.iter().filter_map(|p| Glob::new(p).ok()) {
        set.add(glob);
    }
    set.build().unwrap_or_else(|_| GlobSet::empty())
}

fn is_visible_dir(name: &str) -> bool {
    !name.starts_with('.') && !SKIPPED_DIRS.contains(&name)
}

/// True if the tree shows the folder `dir`: it holds a listed file at some depth, or no file at
/// all. Dot files and dot folders do not count; a skipped folder (`node_modules`, `target`) counts
/// as content that is left out, without being read, and so does a folder that cannot be read.
fn shows_dir(dir: &Path, hidden: &GlobSet, budget: &mut usize) -> bool {
    let mut open = vec![dir.to_path_buf()];
    let mut left_out = false;
    while let Some(dir) = open.pop() {
        let Ok(entries) = std::fs::read_dir(&dir) else {
            left_out = true;
            continue;
        };
        for entry in entries.flatten() {
            if *budget == 0 {
                return true;
            }
            *budget -= 1;
            let path = entry.path();
            let name = entry.file_name().to_string_lossy().into_owned();
            if name.starts_with('.') {
                continue;
            }
            if path.is_dir() {
                if is_visible_dir(&name) {
                    open.push(path);
                } else {
                    left_out = true;
                }
            } else if is_listed(&path) && !hidden.is_match(&name) {
                return true;
            } else {
                left_out = true;
            }
        }
    }
    !left_out
}

/// Folders, markdown files, `.epub` books, `.pdf` files and `.base` files of `dir`.
///
/// Unless `show_all` is set, files whose name matches a glob of `hidden` are left out, and so are
/// folders whose files are all left out (unlisted types or hidden names). A folder without any file
/// is listed. With `show_all`, every folder but the dot and skipped ones is listed.
///
/// The `inbox` folder is listed whatever it holds, and so are the folders leading to it, unless a
/// glob of `hidden` matches its name. Its images are listed as files; images elsewhere are not.
///
/// Sorted like the Azure DevOps wiki: names listed in `.order` first (in that
/// order), then the rest with folders before files, alphabetically.
pub fn list_dir(
    dir: &Path,
    hidden: &[String],
    show_all: bool,
    inbox: Option<&Inbox>,
) -> Result<Vec<DirEntry>, String> {
    let hidden = if show_all {
        GlobSet::empty()
    } else {
        hidden_set(hidden)
    };
    let inbox = inbox.map(|i| i.root.join(&i.folder));
    let in_inbox = inbox.as_deref() == Some(dir);
    // The inbox the tree keeps, whatever it holds.
    let kept =
        inbox.filter(|i| i.is_dir() && !i.file_name().is_some_and(|name| hidden.is_match(name)));
    let order: Vec<String> = std::fs::read_to_string(dir.join(".order"))
        .map(|s| {
            s.lines()
                .map(|l| l.trim().to_string())
                .filter(|l| !l.is_empty())
                .collect()
        })
        .unwrap_or_default();

    let mut entries = Vec::new();
    for entry in std::fs::read_dir(dir).map_err(|e| e.to_string())?.flatten() {
        let path = entry.path();
        let name = entry.file_name().to_string_lossy().into_owned();
        let is_dir = path.is_dir();
        let visible = if is_dir {
            let mut budget = SCAN_BUDGET;
            is_visible_dir(&name)
                && (show_all
                    || kept.as_ref().is_some_and(|i| i.starts_with(&path))
                    || shows_dir(&path, &hidden, &mut budget))
        } else {
            !name.starts_with('.')
                && (is_listed(&path) || (in_inbox && is_image(&path)))
                && !hidden.is_match(&name)
        };
        if visible {
            entries.push(DirEntry {
                has_order: is_dir && path.join(".order").is_file(),
                modified: modified_ms(&path),
                path: crate::path_to_string(&path),
                name,
                is_dir,
            });
        }
    }

    let rank = |e: &DirEntry| {
        let key = if e.is_dir {
            e.name.as_str()
        } else {
            Path::new(&e.name)
                .file_stem()
                .and_then(|s| s.to_str())
                .unwrap_or(&e.name)
        };
        order.iter().position(|o| o == key).unwrap_or(usize::MAX)
    };
    entries.sort_by_cached_key(|e| (rank(e), !e.is_dir, e.name.to_lowercase()));
    Ok(entries)
}

/// Every folder below `dir`, relative to it with forward slashes, whether it holds a file or not.
/// Hidden folders are left out and symlinks are not followed; a missing `dir` has none.
pub fn list_folders(dir: &Path) -> Vec<String> {
    let mut folders = Vec::new();
    let mut open = vec![String::new()];
    while let Some(parent) = open.pop() {
        let Ok(entries) = std::fs::read_dir(dir.join(&parent)) else {
            continue;
        };
        for entry in entries.flatten() {
            let name = entry.file_name().to_string_lossy().into_owned();
            if name.starts_with('.') || !entry.file_type().is_ok_and(|t| t.is_dir()) {
                continue;
            }
            let path = if parent.is_empty() {
                name
            } else {
                format!("{parent}/{name}")
            };
            open.push(path.clone());
            folders.push(path);
        }
    }
    folders.sort();
    folders
}

#[cfg(test)]
mod tests;
