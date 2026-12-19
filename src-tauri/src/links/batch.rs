//! Moving, deleting and restoring several link notes as one operation (#1028): in a Git vault one
//! commit. Each note goes with its archive files, as a single link does (`manage`). A note that
//! cannot be moved is named with its reason; the others are done, and the result lists exactly
//! those, so that Undo takes back what moved and nothing else.

use std::collections::HashMap;
use std::fs;
use std::path::Path;

use serde::{Deserialize, Serialize};
use tauri::State;

use super::manage::{
    folder_of, move_archive, restore_archive, target_path, trash_archive, ArchiveTrash,
    TrashedFile, TRASH_ARCHIVE_DIR,
};
use super::ARCHIVE_DIR;
use crate::command_error::{blocking, CommandError};
use crate::git::{self, Identity};
use crate::vault::{frontmatter, ops, relink};

/// One note to move: into `folder` under its own name (` 2`, … when it is taken) or, with `to`,
/// to exactly that path (Undo puts a note back where it was).
#[derive(Debug, Clone, Deserialize)]
pub struct LinkMove {
    /// The note, relative to the vault.
    pub from: String,
    /// The folder, relative to the vault; ignored when `to` is set.
    #[serde(default)]
    pub folder: String,
    #[serde(default)]
    pub to: Option<String>,
    /// The `archive` list of the note.
    #[serde(default)]
    pub archive: Vec<String>,
}

/// A note of the batch that was moved.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct MovedLink {
    pub from: String,
    pub to: String,
    /// The `archive` list of the note afterwards.
    pub archive: Vec<String>,
}

/// A note of the batch that was left as it was, and why.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct FailedLink {
    pub path: String,
    pub reason: String,
}

/// What a batch move did.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
pub struct LinkMoves {
    pub moved: Vec<MovedLink>,
    pub failed: Vec<FailedLink>,
    /// The notes whose links were rewritten, each once.
    pub relinked: Vec<String>,
    /// What went wrong after a note had moved: archive files that stayed, links not rewritten.
    pub warnings: Vec<String>,
}

/// One note to delete with its archive files.
#[derive(Debug, Clone, Deserialize)]
pub struct LinkTrash {
    pub path: String,
    #[serde(default)]
    pub archive: Vec<String>,
}

/// A note of the batch that went to the trash.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct TrashedLink {
    /// Where it was, relative to the vault.
    pub path: String,
    /// Where it is in `.trash/`, relative to the vault.
    pub trashed: String,
    /// Its archive files in `.trash/.archive/`.
    pub files: Vec<TrashedFile>,
}

/// What a batch delete did.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
pub struct LinkTrashes {
    pub trashed: Vec<TrashedLink>,
    pub failed: Vec<FailedLink>,
    /// Archive files that stayed where they were.
    pub warnings: Vec<String>,
}

/// What a batch restore did.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
pub struct LinkRestores {
    /// The notes that are back, relative to the vault.
    pub restored: Vec<String>,
    pub failed: Vec<FailedLink>,
    /// Archive files that stayed in the trash.
    pub warnings: Vec<String>,
}

fn plural(n: usize) -> String {
    if n == 1 {
        "1 link".into()
    } else {
        format!("{n} links")
    }
}

fn is_note(path: &str) -> bool {
    path.to_ascii_lowercase().ends_with(".md")
}

/// The archive folders the batch writes into are ignored before the checkpoint: a line in the
/// operation commit would go again with its Undo, and Git would then commit the archive files.
fn ignore_archives<'a>(root: &Path, folders: impl Iterator<Item = &'a str>) -> Result<(), String> {
    for folder in folders {
        let dir = if folder.is_empty() {
            ARCHIVE_DIR.to_string()
        } else {
            format!("{}/{ARCHIVE_DIR}", folder.trim_matches('/'))
        };
        git::gitignore_ensure(root, &dir)?;
    }
    Ok(())
}

/// Writes the `archive` list into the frontmatter of the note `path`.
fn write_archive(root: &Path, path: &str, files: &[String]) -> Result<(), String> {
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

/// Moves the notes of `moves` one after the other with their archive files and rewrites the links
/// to them. The index answers for the notes that link to a note; a note of the batch that has
/// moved already is asked for at its new place.
pub fn move_links(
    root: &Path,
    moves: &[LinkMove],
    referrers: impl Fn(&[String]) -> Option<Vec<String>>,
) -> LinkMoves {
    let mut done = LinkMoves::default();
    let mut moved_to: HashMap<String, String> = HashMap::new();
    let mut relinked: Vec<String> = Vec::new();
    for request in moves {
        let from = request.from.as_str();
        if !is_note(from) {
            done.failed.push(FailedLink {
                path: from.into(),
                reason: "not a note".into(),
            });
            continue;
        }
        let target = match &request.to {
            Some(to) => crate::cli_write::folder_path(root, folder_of(to))
                .map(|_| to.clone())
                .map_err(|e| match e {
                    crate::cli::CliError::Usage(m) | crate::cli::CliError::Failed(m) => m,
                }),
            None => target_path(root, from, &request.folder, None, "", &request.archive),
        };
        let to = match target {
            Ok(to) => to,
            Err(reason) => {
                done.failed.push(FailedLink {
                    path: from.into(),
                    reason,
                });
                continue;
            }
        };
        // In its place already: nothing to do, nothing to undo.
        if to == from {
            continue;
        }
        let remapped = |targets: &[String]| {
            referrers(targets).map(|list| {
                list.into_iter()
                    .map(|p| moved_to.get(&p).cloned().unwrap_or(p))
                    .collect()
            })
        };
        match relink::rename_with_links(root, &root.join(from), &root.join(&to), remapped) {
            Ok(changes) => relinked.extend(changes.into_iter().map(|c| c.path)),
            // The note moved, only links stayed: it counts as moved.
            Err(why) if !root.join(from).exists() && root.join(&to).exists() => {
                done.warnings.push(format!("{from}: {why}"));
            }
            Err(reason) => {
                done.failed.push(FailedLink {
                    path: from.into(),
                    reason,
                });
                continue;
            }
        }
        moved_to.insert(from.to_string(), to.clone());
        let archive = move_archive(root, from, &to, &request.archive);
        done.warnings.extend(archive.failed);
        if archive.files != request.archive {
            if let Err(why) = write_archive(root, &to, &archive.files) {
                done.warnings
                    .push(format!("{to}: the archive list was not written: {why}"));
            }
        }
        done.moved.push(MovedLink {
            from: from.into(),
            to,
            archive: archive.files,
        });
    }
    // A note that links to a note of the batch and moved itself is named at its new place.
    let mut seen = std::collections::HashSet::new();
    done.relinked = relinked
        .into_iter()
        .map(|p| moved_to.get(&p).cloned().unwrap_or(p))
        .filter(|p| seen.insert(p.clone()))
        .collect();
    done
}

/// [`move_links`] as one operation: in a Git vault one commit.
pub fn move_links_in_git(
    root: &Path,
    moves: &[LinkMove],
    fallback: Option<&Identity>,
    referrers: impl Fn(&[String]) -> Option<Vec<String>>,
) -> Result<LinkMoves, String> {
    let folders: Vec<&str> = moves
        .iter()
        .filter(|m| !m.archive.is_empty())
        .map(|m| m.to.as_deref().map_or(m.folder.as_str(), folder_of))
        .collect();
    ignore_archives(root, folders.into_iter())?;
    ops::commit_around(
        root,
        "move",
        fallback,
        || Ok(move_links(root, moves, referrers)),
        |done| {
            let mut folders: Vec<&str> = done.moved.iter().map(|m| folder_of(&m.to)).collect();
            folders.sort_unstable();
            folders.dedup();
            let into = match folders.as_slice() {
                [one] => format!(" -> {}", if one.is_empty() { "/" } else { one }),
                _ => String::new(),
            };
            (
                "move",
                format!(
                    "move: {}{into}{}",
                    plural(done.moved.len()),
                    ops::links_suffix(done.relinked.len())
                ),
            )
        },
    )
}

/// Moves the notes of `notes` and their archive files to the trash, one after the other.
pub fn trash_links(root: &Path, notes: &[LinkTrash]) -> LinkTrashes {
    let mut done = LinkTrashes::default();
    for LinkTrash { path, archive } in notes {
        if !is_note(path) || root.join(path).is_dir() {
            done.failed.push(FailedLink {
                path: path.clone(),
                reason: "not a note".into(),
            });
            continue;
        }
        let trashed = match crate::fileops::trash_path(root, &root.join(path)) {
            Ok(trashed) => ops::display(
                &dunce::canonicalize(root).unwrap_or_else(|_| root.to_path_buf()),
                &trashed,
            ),
            Err(reason) => {
                done.failed.push(FailedLink {
                    path: path.clone(),
                    reason,
                });
                continue;
            }
        };
        let ArchiveTrash {
            trashed: files,
            failed,
        } = trash_archive(root, path, archive);
        done.warnings
            .extend(failed.into_iter().map(|why| format!("{path}: {why}")));
        done.trashed.push(TrashedLink {
            path: path.clone(),
            trashed,
            files,
        });
    }
    done
}

/// [`trash_links`] as one operation: in a Git vault one commit.
pub fn trash_links_in_git(
    root: &Path,
    notes: &[LinkTrash],
    fallback: Option<&Identity>,
) -> Result<LinkTrashes, String> {
    if notes.iter().any(|n| !n.archive.is_empty()) {
        git::gitignore_ensure(root, TRASH_ARCHIVE_DIR)?;
    }
    ops::commit_around(
        root,
        "delete",
        fallback,
        || Ok(trash_links(root, notes)),
        |done| ("delete", format!("delete: {}", plural(done.trashed.len()))),
    )
}

/// Puts the notes that [`trash_links`] moved to the trash back with their archive files. A note
/// whose place is taken stays in the trash and is named.
pub fn restore_links(root: &Path, notes: &[TrashedLink]) -> LinkRestores {
    let mut done = LinkRestores::default();
    for TrashedLink {
        path,
        trashed,
        files,
    } in notes
    {
        let inside_trash = trashed.starts_with(".trash/") && !trashed.split('/').any(|p| p == "..");
        let result = if !inside_trash || !is_note(path) {
            Err("not a deleted link".to_string())
        } else {
            crate::cli_write::folder_path(root, folder_of(path))
                .map_err(|e| match e {
                    crate::cli::CliError::Usage(m) | crate::cli::CliError::Failed(m) => m,
                })
                .and_then(|_| {
                    crate::fileops::rename_path(root, &root.join(trashed), &root.join(path))
                })
        };
        if let Err(reason) = result {
            done.failed.push(FailedLink {
                path: path.clone(),
                reason,
            });
            continue;
        }
        done.warnings.extend(
            restore_archive(root, path, files)
                .into_iter()
                .map(|why| format!("{path}: {why}")),
        );
        done.restored.push(path.clone());
    }
    done
}

/// [`restore_links`] as one operation: in a Git vault one commit.
pub fn restore_links_in_git(
    root: &Path,
    notes: &[TrashedLink],
    fallback: Option<&Identity>,
) -> Result<LinkRestores, String> {
    let folders: Vec<&str> = notes
        .iter()
        .filter(|n| !n.files.is_empty())
        .map(|n| folder_of(&n.path))
        .collect();
    ignore_archives(root, folders.into_iter())?;
    ops::commit_around(
        root,
        "restore",
        fallback,
        || Ok(restore_links(root, notes)),
        |done| {
            (
                "restore",
                format!("restore: {}", plural(done.restored.len())),
            )
        },
    )
}

/// [`move_links_in_git`] in the open vault, on the blocking pool (it may wait for the vault lock).
#[tauri::command]
pub async fn move_links_batch(
    app: tauri::AppHandle,
    state: State<'_, crate::AppState>,
    moves: Vec<LinkMove>,
    name: Option<String>,
    email: Option<String>,
) -> Result<LinkMoves, CommandError> {
    let root = crate::commands::files::vault_root_of(&state)?;
    let fallback = crate::commands::vault_git::identity_of(name, email);
    let referrers = crate::commands::files::referrers_of(app);
    blocking(move || move_links_in_git(&root, &moves, fallback.as_ref(), referrers)).await
}

/// [`trash_links_in_git`] in the open vault, on the blocking pool.
#[tauri::command]
pub async fn trash_links_batch(
    state: State<'_, crate::AppState>,
    notes: Vec<LinkTrash>,
    name: Option<String>,
    email: Option<String>,
) -> Result<LinkTrashes, CommandError> {
    let root = crate::commands::files::vault_root_of(&state)?;
    let fallback = crate::commands::vault_git::identity_of(name, email);
    blocking(move || trash_links_in_git(&root, &notes, fallback.as_ref())).await
}

/// [`restore_links_in_git`] in the open vault, on the blocking pool.
#[tauri::command]
pub async fn restore_links_batch(
    state: State<'_, crate::AppState>,
    notes: Vec<TrashedLink>,
    name: Option<String>,
    email: Option<String>,
) -> Result<LinkRestores, CommandError> {
    let root = crate::commands::files::vault_root_of(&state)?;
    let fallback = crate::commands::vault_git::identity_of(name, email);
    blocking(move || restore_links_in_git(&root, &notes, fallback.as_ref())).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_dir::TestDir;

    fn vault(files: &[(&str, &str)]) -> TestDir {
        let root = TestDir::nested("nixe-link-batch-", "vault");
        for (name, text) in files {
            let path = root.join(name);
            fs::create_dir_all(path.parent().unwrap()).unwrap();
            fs::write(path, text).unwrap();
        }
        root
    }

    fn git_vault(files: &[(&str, &str)]) -> TestDir {
        let root = vault(files);
        let repo = git2::Repository::init(&root).unwrap();
        let mut cfg = repo.config().unwrap();
        cfg.set_str("user.name", "T").unwrap();
        cfg.set_str("user.email", "t@example.com").unwrap();
        git::gitignore_ensure(&root, "Links/.archive").unwrap();
        git::vault_commit(&root, Some("init"), None).unwrap();
        root
    }

    fn log(root: &Path) -> Vec<String> {
        let r = git2::Repository::open(root).unwrap();
        let mut walk = r.revwalk().unwrap();
        walk.push_head().unwrap();
        walk.map(|o| {
            let commit = r.find_commit(o.unwrap()).unwrap();
            commit.summary().unwrap().unwrap_or("").to_owned()
        })
        .collect()
    }

    fn note(archive: &[&str]) -> String {
        let mut text = String::from("---\ntype: link\nurl: https://example.com/\n");
        if !archive.is_empty() {
            text.push_str("archive:\n");
            for file in archive {
                text.push_str(&format!("  - {file}\n"));
            }
        }
        text.push_str("---\n");
        text
    }

    fn into(folder: &str, paths: &[&str]) -> Vec<LinkMove> {
        paths
            .iter()
            .map(|from| LinkMove {
                from: from.to_string(),
                folder: folder.into(),
                to: None,
                archive: Vec::new(),
            })
            .collect()
    }

    fn back(done: &LinkMoves) -> Vec<LinkMove> {
        done.moved
            .iter()
            .map(|m| LinkMove {
                from: m.to.clone(),
                folder: String::new(),
                to: Some(m.from.clone()),
                archive: m.archive.clone(),
            })
            .collect()
    }

    const FIVE: [&str; 5] = [
        "Links/A.md",
        "Links/B.md",
        "Links/C.md",
        "Links/D.md",
        "Links/E.md",
    ];

    #[test]
    fn five_links_move_as_one_commit_and_undo_brings_them_back() {
        let files: Vec<(&str, String)> = FIVE.iter().map(|p| (*p, note(&[]))).collect();
        let mut files: Vec<(&str, &str)> = files.iter().map(|(p, t)| (*p, t.as_str())).collect();
        files.push(("Index.md", "[[A]] [[Links/B]]"));
        let root = git_vault(&files);
        let done = move_links_in_git(&root, &into("Links/Read", &FIVE), None, |_| None).unwrap();
        assert_eq!(done.moved.len(), 5);
        assert!(done.failed.is_empty());
        for path in FIVE {
            assert!(!root.join(path).exists(), "{path}");
            assert!(root.join(path.replace("Links/", "Links/Read/")).is_file());
        }
        assert_eq!(done.relinked, ["Index.md"]);
        assert_eq!(
            fs::read_to_string(root.join("Index.md")).unwrap(),
            "[[A]] [[B]]"
        );
        assert_eq!(
            log(&root),
            ["move: 5 links -> Links/Read, links in 1 note", "init"]
        );
        let op = git::last_operation(&root).unwrap().unwrap();
        assert_eq!(op.kind, "move");

        let undone = move_links_in_git(&root, &back(&done), None, |_| None).unwrap();
        assert_eq!(undone.moved.len(), 5);
        for path in FIVE {
            assert!(root.join(path).is_file(), "{path}");
        }
        assert!(!root.join("Links/Read").read_dir().unwrap().any(|e| e
            .unwrap()
            .path()
            .extension()
            .is_some_and(|x| x == "md")));
    }

    #[test]
    fn the_archive_files_follow_and_the_note_lists_them_under_its_new_name() {
        let root = vault(&[
            ("Links/A.md", &note(&[".archive/A.html", ".archive/A.png"])),
            ("Links/.archive/A.html", "page"),
            ("Links/.archive/A.png", "shot"),
            ("Links/Read/A.md", &note(&[])),
        ]);
        let mut moves = into("Links/Read", &["Links/A.md"]);
        moves[0].archive = vec![".archive/A.html".into(), ".archive/A.png".into()];
        let done = move_links_in_git(&root, &moves, None, |_| None).unwrap();
        // The name is taken: the note and its archive get a number.
        assert_eq!(done.moved[0].to, "Links/Read/A 2.md");
        assert_eq!(
            done.moved[0].archive,
            [".archive/A 2.html", ".archive/A 2.png"]
        );
        assert!(root.join("Links/Read/.archive/A 2.html").is_file());
        let text = fs::read_to_string(root.join("Links/Read/A 2.md")).unwrap();
        assert!(text.contains("  - .archive/A 2.html\n"), "{text}");
        assert!(done.warnings.is_empty(), "{:?}", done.warnings);

        // Undo puts note and archive back under the old names.
        let undone = move_links_in_git(&root, &back(&done), None, |_| None).unwrap();
        assert_eq!(undone.moved[0].to, "Links/A.md");
        assert_eq!(
            undone.moved[0].archive,
            [".archive/A.html", ".archive/A.png"]
        );
        assert_eq!(
            fs::read_to_string(root.join("Links/.archive/A.html")).unwrap(),
            "page"
        );
        let text = fs::read_to_string(root.join("Links/A.md")).unwrap();
        assert!(text.contains("  - .archive/A.html\n"), "{text}");
    }

    #[test]
    fn two_notes_of_one_name_both_move_and_the_second_gets_a_number() {
        let root = vault(&[("Links/X/A.md", &note(&[])), ("Links/Y/A.md", &note(&[]))]);
        let done = move_links(
            &root,
            &into("Links", &["Links/X/A.md", "Links/Y/A.md"]),
            |_| None,
        );
        let to: Vec<&str> = done.moved.iter().map(|m| m.to.as_str()).collect();
        assert_eq!(to, ["Links/A.md", "Links/A 2.md"]);
    }

    #[test]
    fn a_link_that_fails_is_named_and_undo_takes_back_only_the_others() {
        let root = git_vault(&[
            ("Links/A.md", &note(&[])),
            ("Links/B.md", &note(&[])),
            ("Links/C.md", &note(&[])),
        ]);
        let done = move_links_in_git(
            &root,
            &into(
                "Links/Read",
                &["Links/A.md", "Links/Missing.md", "Links/C.md"],
            ),
            None,
            |_| None,
        )
        .unwrap();
        let moved: Vec<&str> = done.moved.iter().map(|m| m.from.as_str()).collect();
        assert_eq!(moved, ["Links/A.md", "Links/C.md"]);
        assert_eq!(done.failed.len(), 1);
        assert_eq!(done.failed[0].path, "Links/Missing.md");
        assert!(!done.failed[0].reason.is_empty());
        assert_eq!(log(&root)[0], "move: 2 links -> Links/Read");

        // B is put where A was meanwhile: A stays and is named, C goes back.
        fs::write(root.join("Links/A.md"), "other").unwrap();
        let undone = move_links(&root, &back(&done), |_| None);
        assert_eq!(undone.moved.len(), 1);
        assert_eq!(undone.moved[0].to, "Links/C.md");
        assert_eq!(undone.failed[0].path, "Links/Read/A.md");
        assert!(root.join("Links/Read/A.md").is_file());
        assert!(root.join("Links/B.md").is_file());
    }

    #[test]
    fn a_note_of_the_batch_that_moved_is_asked_for_at_its_new_place() {
        let root = vault(&[("Links/A.md", "[[Links/B]]"), ("Links/B.md", &note(&[]))]);
        // The index still lists A at its old place as the note that links to B.
        let stale = |targets: &[String]| {
            targets
                .iter()
                .any(|t| t == "Links/B.md")
                .then(|| vec!["Links/A.md".to_string()])
                .or(Some(Vec::new()))
        };
        let done = move_links(
            &root,
            &into("Links/Read", &["Links/A.md", "Links/B.md"]),
            stale,
        );
        assert_eq!(done.moved.len(), 2);
        assert_eq!(
            fs::read_to_string(root.join("Links/Read/A.md")).unwrap(),
            "[[B]]"
        );
        assert_eq!(done.relinked, ["Links/Read/A.md"]);
    }

    #[test]
    fn only_notes_are_moved_or_deleted() {
        let root = vault(&[("Links/Sub/A.md", &note(&[]))]);
        let done = move_links(&root, &into("Links/Read", &["Links/Sub"]), |_| None);
        assert_eq!(done.failed[0].reason, "not a note");
        let trashed = trash_links(
            &root,
            &[LinkTrash {
                path: "Links/Sub".into(),
                archive: Vec::new(),
            }],
        );
        assert_eq!(trashed.failed[0].reason, "not a note");
        assert!(root.join("Links/Sub/A.md").is_file());
    }

    #[test]
    fn five_links_are_deleted_as_one_commit_and_restored_with_their_archive_files() {
        let texts: Vec<(String, String)> = FIVE
            .iter()
            .map(|p| {
                let stem = p.trim_start_matches("Links/").trim_end_matches(".md");
                (p.to_string(), note(&[&format!(".archive/{stem}.html")]))
            })
            .collect();
        let mut files: Vec<(String, String)> = texts.clone();
        for p in FIVE {
            let stem = p.trim_start_matches("Links/").trim_end_matches(".md");
            files.push((
                format!("Links/.archive/{stem}.html"),
                format!("page {stem}"),
            ));
        }
        let refs: Vec<(&str, &str)> = files
            .iter()
            .map(|(p, t)| (p.as_str(), t.as_str()))
            .collect();
        let root = git_vault(&refs);
        let notes: Vec<LinkTrash> = FIVE
            .iter()
            .map(|p| {
                let stem = p.trim_start_matches("Links/").trim_end_matches(".md");
                LinkTrash {
                    path: p.to_string(),
                    archive: vec![format!(".archive/{stem}.html")],
                }
            })
            .collect();
        let done = trash_links_in_git(&root, &notes, None).unwrap();
        assert_eq!(done.trashed.len(), 5);
        assert!(done.failed.is_empty() && done.warnings.is_empty());
        // The trash of the archive is ignored before the operation, not by it.
        assert_eq!(
            log(&root),
            ["delete: 5 links", "checkpoint before delete", "init"]
        );
        for p in FIVE {
            assert!(!root.join(p).exists());
        }
        assert!(!root.join("Links/.archive/A.html").exists());
        assert_eq!(done.trashed[0].trashed, ".trash/A.md");
        assert_eq!(done.trashed[0].files[0].name, "A.html");

        let restored = restore_links_in_git(&root, &done.trashed, None).unwrap();
        assert_eq!(restored.restored.len(), 5);
        assert!(restored.failed.is_empty() && restored.warnings.is_empty());
        for (p, text) in &texts {
            assert_eq!(&fs::read_to_string(root.join(p)).unwrap(), text);
        }
        assert_eq!(
            fs::read_to_string(root.join("Links/.archive/A.html")).unwrap(),
            "page A"
        );
        assert_eq!(log(&root)[0], "restore: 5 links");
        assert!(git::vault_status(&root)
            .unwrap()
            .unwrap()
            .changes
            .is_empty());
    }

    #[test]
    fn a_note_whose_place_is_taken_stays_in_the_trash() {
        let root = vault(&[("Links/A.md", "a"), ("Links/B.md", "b")]);
        let notes: Vec<LinkTrash> = ["Links/A.md", "Links/Missing.md", "Links/B.md"]
            .iter()
            .map(|p| LinkTrash {
                path: p.to_string(),
                archive: Vec::new(),
            })
            .collect();
        let done = trash_links(&root, &notes);
        assert_eq!(done.trashed.len(), 2);
        assert_eq!(done.failed[0].path, "Links/Missing.md");
        fs::write(root.join("Links/A.md"), "new").unwrap();
        let restored = restore_links(&root, &done.trashed);
        assert_eq!(restored.restored, ["Links/B.md"]);
        assert_eq!(restored.failed[0].path, "Links/A.md");
        assert_eq!(fs::read_to_string(root.join("Links/A.md")).unwrap(), "new");
        assert!(root.join(".trash/A.md").is_file());
    }

    #[test]
    fn restoring_refuses_a_path_outside_the_trash() {
        let root = vault(&[("Notes/Keep.md", "keep")]);
        let evil = [
            TrashedLink {
                path: "Links/X.md".into(),
                trashed: "Notes/Keep.md".into(),
                files: Vec::new(),
            },
            TrashedLink {
                path: "Links/Y.md".into(),
                trashed: ".trash/../Notes/Keep.md".into(),
                files: Vec::new(),
            },
        ];
        let restored = restore_links(&root, &evil);
        assert_eq!(restored.failed.len(), 2);
        assert!(root.join("Notes/Keep.md").is_file());
    }
}
