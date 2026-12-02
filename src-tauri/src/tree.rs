//! Directory listing for the sidebar tree.

use std::path::Path;

use globset::{Glob, GlobSet, GlobSetBuilder};
use serde::Serialize;

const MARKDOWN_EXTENSIONS: &[&str] = &["md", "markdown", "mdown", "mkd", "mdx"];
/// Books the reader opens (ADR 0009) and PDFs the PDF tab opens (ADR 0013); they are listed next
/// to the notes.
const BOOK_EXTENSIONS: &[&str] = &["epub", "pdf"];
/// Bases (tables of the notes), listed next to the notes.
const BASE_EXTENSIONS: &[&str] = &["base"];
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
/// Sorted like the Azure DevOps wiki: names listed in `.order` first (in that
/// order), then the rest with folders before files, alphabetically.
pub fn list_dir(dir: &Path, hidden: &[String], show_all: bool) -> Result<Vec<DirEntry>, String> {
    let hidden = if show_all {
        GlobSet::empty()
    } else {
        hidden_set(hidden)
    };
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
            is_visible_dir(&name) && (show_all || shows_dir(&path, &hidden, &mut budget))
        } else {
            !name.starts_with('.') && is_listed(&path) && !hidden.is_match(&name)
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
mod tests {
    use super::*;
    use crate::test_dir::TestDir;
    use std::fs;

    #[test]
    fn lists_every_sub_folder_but_the_hidden_ones() {
        let root = TestDir::new("nixe-folders-");
        for dir in ["Recipes/Cakes", "Empty", ".archive", "Recipes/.archive"] {
            fs::create_dir_all(root.join(dir)).unwrap();
        }
        fs::write(root.join("Note.md"), "").unwrap();
        assert_eq!(list_folders(&root), ["Empty", "Recipes", "Recipes/Cakes"]);
        assert!(list_folders(&root.join("missing")).is_empty());
    }

    #[test]
    fn lists_markdown_sorted_by_order_file() {
        let root = TestDir::new("nixe-tree-");
        fs::create_dir_all(root.join("Zeta")).unwrap();
        fs::create_dir_all(root.join("Empty")).unwrap();
        fs::create_dir_all(root.join(".attachments")).unwrap();
        fs::write(root.join("Zeta/page.md"), "").unwrap();
        fs::write(root.join("Home.md"), "").unwrap();
        fs::write(root.join("Alpha.md"), "").unwrap();
        fs::write(root.join("Beta.md"), "").unwrap();
        fs::write(root.join("image.png"), "").unwrap();
        fs::write(root.join(".order"), "Home\nZeta\n").unwrap();

        let names: Vec<String> = list_dir(&root, &[], false)
            .unwrap()
            .into_iter()
            .map(|e| e.name)
            .collect();
        assert_eq!(names, ["Home.md", "Zeta", "Empty", "Alpha.md", "Beta.md"]);
    }

    #[test]
    fn lists_a_folder_that_holds_no_file_at_any_depth() {
        let root = TestDir::new("nixe-tree-empty-");
        for dir in ["Untitled", "Nested/Deeper/Deepest", "DotFiles/Sub"] {
            fs::create_dir_all(root.join(dir)).unwrap();
        }
        fs::create_dir_all(root.join("DotFolder/.cache")).unwrap();
        fs::write(root.join("DotFiles/.DS_Store"), "").unwrap();
        fs::write(root.join("DotFiles/Sub/.draft.md"), "").unwrap();
        fs::write(root.join("DotFolder/.cache/image.png"), "").unwrap();
        assert_eq!(
            filtered(&root, AGENT_FILES, false),
            ["DotFiles", "DotFolder", "Nested", "Untitled"]
        );
        assert_eq!(filtered(&root.join("Nested"), &[], false), ["Deeper"]);
    }

    #[test]
    fn hides_a_folder_whose_files_are_all_left_out_unless_all_files_are_shown() {
        let root = TestDir::new("nixe-tree-left-out-");
        for dir in [
            "Agents/Empty",
            "Deep/Sub",
            "Mixed/Empty",
            "Pictures",
            "Dot/.cache",
            "Code/node_modules",
        ] {
            fs::create_dir_all(root.join(dir)).unwrap();
        }
        for file in [
            "Agents/CLAUDE.md",
            "Deep/Sub/a.png",
            "Mixed/a.png",
            "Pictures/a.png",
            "Pictures/.draft.md",
            "Code/node_modules/readme.md",
        ] {
            fs::write(root.join(file), "").unwrap();
        }
        assert_eq!(filtered(&root, AGENT_FILES, false), ["Dot"]);
        // Skipped and dot folders stay hidden even then.
        assert_eq!(
            filtered(&root, AGENT_FILES, true),
            ["Agents", "Code", "Deep", "Dot", "Mixed", "Pictures"]
        );
        assert!(filtered(&root.join("Code"), AGENT_FILES, true).is_empty());
        assert!(filtered(&root.join("Dot"), AGENT_FILES, true).is_empty());
    }

    #[test]
    fn reports_the_modified_time_in_milliseconds() {
        let root = TestDir::new("nixe-tree-mtime-");
        fs::write(root.join("Note.md"), "").unwrap();
        let entries = list_dir(&root, &[], false).unwrap();
        // After 2001-09-09 in milliseconds, so not seconds and not the 0 of an unknown time.
        assert!(entries[0].modified > 1_000_000_000_000);
    }

    #[test]
    fn lists_epub_books_and_folders_that_hold_only_books() {
        let root = TestDir::new("nixe-tree-epub-");
        fs::create_dir_all(root.join("Shelf/Sub")).unwrap();
        fs::create_dir_all(root.join("Pictures")).unwrap();
        fs::write(root.join("Shelf/Sub/Novel.EPUB"), "").unwrap();
        fs::write(root.join("Book.epub"), "").unwrap();
        fs::write(root.join("Pictures/a.png"), "").unwrap();
        let names: Vec<String> = list_dir(&root, &[], false)
            .unwrap()
            .into_iter()
            .map(|e| e.name)
            .collect();
        assert_eq!(names, ["Shelf", "Book.epub"]);
        let inner: Vec<String> = list_dir(&root.join("Shelf/Sub"), &[], false)
            .unwrap()
            .into_iter()
            .map(|e| e.name)
            .collect();
        assert_eq!(inner, ["Novel.EPUB"]);
    }

    #[test]
    fn lists_pdfs_in_any_case_and_folders_that_hold_only_pdfs() {
        let root = TestDir::new("nixe-tree-pdf-");
        fs::create_dir_all(root.join("Papers/Sub")).unwrap();
        fs::write(root.join("Papers/Sub/Study.PDF"), "").unwrap();
        fs::write(root.join("Manual.pdf"), "").unwrap();
        fs::write(root.join(".hidden.pdf"), "").unwrap();
        assert_eq!(filtered(&root, &[], false), ["Papers", "Manual.pdf"]);
        assert_eq!(filtered(&root.join("Papers"), &[], false), ["Sub"]);
        assert_eq!(
            filtered(&root.join("Papers/Sub"), &[], false),
            ["Study.PDF"]
        );
    }

    #[test]
    fn lists_bases_and_folders_that_hold_only_bases() {
        let root = TestDir::new("nixe-tree-base-");
        fs::create_dir_all(root.join("Tables/Sub")).unwrap();
        fs::write(root.join("Tables/Sub/Reading.BASE"), "").unwrap();
        fs::write(root.join("Library.base"), "").unwrap();
        fs::write(root.join(".hidden.base"), "").unwrap();
        let names = |dir: &Path| -> Vec<String> {
            list_dir(dir, &[], false)
                .unwrap()
                .into_iter()
                .map(|e| e.name)
                .collect()
        };
        assert_eq!(names(&root), ["Tables", "Library.base"]);
        assert_eq!(names(&root.join("Tables")), ["Sub"]);
        assert_eq!(names(&root.join("Tables/Sub")), ["Reading.BASE"]);
    }

    const AGENT_FILES: &[&str] = &["CLAUDE.md", "AGENTS.md", "GEMINI.md"];

    fn filtered(dir: &Path, hidden: &[&str], show_all: bool) -> Vec<String> {
        let hidden: Vec<String> = hidden.iter().map(|p| p.to_string()).collect();
        list_dir(dir, &hidden, show_all)
            .unwrap()
            .into_iter()
            .map(|e| e.name)
            .collect()
    }

    fn agent_vault() -> TestDir {
        let root = TestDir::new("nixe-tree-hidden-");
        fs::create_dir_all(root.join("Project/Sub")).unwrap();
        fs::create_dir_all(root.join("Agents")).unwrap();
        for file in [
            "Home.md",
            "CLAUDE.md",
            "AGENTS.md",
            "Project/Plan.md",
            "Project/GEMINI.md",
            "Project/Sub/CLAUDE.md",
            "Agents/AGENTS.md",
        ] {
            fs::write(root.join(file), "").unwrap();
        }
        root
    }

    #[test]
    fn hides_matching_files_in_every_folder_and_folders_that_hold_nothing_else() {
        let root = agent_vault();
        assert_eq!(filtered(&root, AGENT_FILES, false), ["Project", "Home.md"]);
        let project = root.join("Project");
        assert_eq!(filtered(&project, AGENT_FILES, false), ["Plan.md"]);
        assert!(filtered(&project.join("Sub"), AGENT_FILES, false).is_empty());
    }

    #[test]
    fn show_all_lists_the_hidden_files_and_their_folders() {
        let root = agent_vault();
        assert_eq!(
            filtered(&root, AGENT_FILES, true),
            ["Agents", "Project", "AGENTS.md", "CLAUDE.md", "Home.md"]
        );
        assert_eq!(
            filtered(&root.join("Project"), AGENT_FILES, true),
            ["Sub", "GEMINI.md", "Plan.md"]
        );
    }

    #[test]
    fn matches_globs_against_the_file_name_and_skips_invalid_patterns() {
        let root = agent_vault();
        assert_eq!(
            filtered(&root.join("Project"), &["[", "P*.md"], false),
            ["Sub", "GEMINI.md"]
        );
        // The match is case-sensitive, and an empty list hides nothing.
        assert_eq!(filtered(&root, &["claude.md"], false).len(), 5);
        assert_eq!(filtered(&root, &[], false).len(), 5);
    }

    /// Agent scripts show in the Scripts view, not in the tree (ADR 0011 "Storage", #298).
    #[test]
    fn never_lists_the_agents_folder() {
        let root = TestDir::new("nixe-tree-agents-");
        fs::create_dir_all(root.join(".agents/scripts")).unwrap();
        fs::write(root.join(".agents/scripts/summarize.md"), "").unwrap();
        fs::write(root.join("Note.md"), "").unwrap();
        assert_eq!(filtered(&root, &[], false), ["Note.md"]);
        assert_eq!(filtered(&root, &[], true), ["Note.md"]);
    }

    #[test]
    fn show_all_keeps_dot_files_hidden() {
        let root = TestDir::new("nixe-tree-dot-");
        fs::write(root.join(".secret.md"), "").unwrap();
        fs::write(root.join("Note.md"), "").unwrap();
        assert_eq!(filtered(&root, &[], true), ["Note.md"]);
    }
}
