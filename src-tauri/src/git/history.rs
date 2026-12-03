//! The history of a note, deleted and recent notes, the changes between two commits and the
//! vault log.

use std::path::Path;

use serde::Serialize;

use super::operation::operation_of;
use super::{e, ChangeKind, Git2Backend, GitChange};

/// One commit that touched a note (#105).
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HistoryEntry {
    pub id: String,
    pub author: String,
    /// Seconds since the epoch.
    pub time: i64,
    /// First line of the message.
    pub message: String,
    /// The path of the note in this commit (differs from the open path after a rename).
    pub path: String,
    /// First parent; `None` for the commit that created the note's repository.
    pub parent: Option<String>,
    /// The path of the note in the parent (the old name when this commit renamed it).
    pub parent_path: String,
    /// The kind of vault operation that wrote this commit (#241); `None` for other commits.
    pub operation: Option<String>,
}

fn blob_id(tree: &git2::Tree, path: &str) -> Option<git2::Oid> {
    tree.get_path(Path::new(path)).ok().map(|e| e.id())
}

/// The commits that touched `path`, newest first, following renames. Skips `offset` matches
/// and returns at most `limit`. The walk starts at HEAD every time; a commit costs two tree
/// lookups, so a few thousand commits stay well under a second.
pub fn note_history(
    root: &Path,
    path: &str,
    offset: usize,
    limit: usize,
) -> Result<Vec<HistoryEntry>, String> {
    let Some(backend) = Git2Backend::open(root) else {
        return Ok(vec![]);
    };
    let repo = &backend.repo;
    if repo.head().is_err() {
        return Ok(vec![]);
    }
    let mut walk = repo.revwalk().map_err(e)?;
    walk.set_sorting(git2::Sort::TOPOLOGICAL | git2::Sort::TIME)
        .map_err(e)?;
    walk.push_head().map_err(e)?;
    let mut current = path.to_owned();
    let mut out = Vec::new();
    let mut seen = 0usize;
    for oid in walk {
        let commit = repo.find_commit(oid.map_err(e)?).map_err(e)?;
        let tree = commit.tree().map_err(e)?;
        let Some(here) = blob_id(&tree, &current) else {
            continue;
        };
        let parents: Vec<git2::Commit> = commit.parents().collect();
        let in_parents: Vec<Option<git2::Oid>> = parents
            .iter()
            .map(|p| p.tree().ok().and_then(|t| blob_id(&t, &current)))
            .collect();
        // Untouched: some parent has the same content (also covers a merge that took one side).
        if in_parents.contains(&Some(here)) {
            continue;
        }
        let mut parent_path = current.clone();
        let mut renamed_from = None;
        if let Some(first) = parents.first() {
            if in_parents[0].is_none() {
                // Added here, or renamed here: look for the old name.
                let ptree = first.tree().map_err(e)?;
                let mut diff = repo
                    .diff_tree_to_tree(Some(&ptree), Some(&tree), None)
                    .map_err(e)?;
                let mut find = git2::DiffFindOptions::new();
                find.renames(true);
                diff.find_similar(Some(&mut find)).map_err(e)?;
                for d in diff.deltas() {
                    if d.status() == git2::Delta::Renamed
                        && d.new_file().path().and_then(Path::to_str) == Some(current.as_str())
                    {
                        renamed_from = d
                            .old_file()
                            .path()
                            .and_then(Path::to_str)
                            .map(str::to_owned);
                    }
                }
                if let Some(old) = &renamed_from {
                    parent_path = old.clone();
                }
            }
        }
        if seen >= offset {
            out.push(HistoryEntry {
                id: commit.id().to_string(),
                author: commit.author().name().unwrap_or("").to_owned(),
                time: commit.time().seconds(),
                message: commit.summary().ok().flatten().unwrap_or("").to_owned(),
                path: current.clone(),
                parent: parents.first().map(|p| p.id().to_string()),
                parent_path,
                operation: operation_of(&commit).map(|o| o.kind),
            });
            if out.len() >= limit {
                break;
            }
        }
        seen += 1;
        if let Some(old) = renamed_from {
            current = old;
        }
    }
    Ok(out)
}

/// The text of a note at `rev` (a commit id; `HEAD` works too), or the file on disk for
/// `None`. A note that does not exist there reads as an empty text.
pub fn note_version(root: &Path, path: &str, rev: Option<&str>) -> Result<String, String> {
    let Some(rev) = rev else {
        return Ok(std::fs::read_to_string(root.join(path)).unwrap_or_default());
    };
    let backend =
        Git2Backend::open(root).ok_or_else(|| "the vault is not a Git repository".to_string())?;
    let repo = &backend.repo;
    let tree = repo
        .revparse_single(rev)
        .and_then(|o| o.peel_to_commit())
        .and_then(|c| c.tree())
        .map_err(e)?;
    let Some(entry) = tree.get_path(Path::new(path)).ok() else {
        return Ok(String::new());
    };
    let blob = repo.find_blob(entry.id()).map_err(e)?;
    Ok(String::from_utf8_lossy(blob.content()).into_owned())
}

/// A note that a recent commit deleted (#106).
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DeletedNote {
    /// Vault-relative path of the deleted note.
    pub path: String,
    /// The commit that deleted it.
    pub id: String,
    /// The parent of that commit, which still has the note: restore reads it from there.
    pub parent: String,
    pub author: String,
    /// Seconds since the epoch.
    pub time: i64,
    pub message: String,
}

/// The Markdown notes that the last `commits` commits (first-parent, newest first) deleted
/// and that do not exist in HEAD now. A note deleted twice is listed once, at its newest deletion.
pub fn deleted_notes(root: &Path, commits: usize) -> Result<Vec<DeletedNote>, String> {
    let Some(backend) = Git2Backend::open(root) else {
        return Ok(vec![]);
    };
    let repo = &backend.repo;
    if repo.head().is_err() {
        return Ok(vec![]);
    }
    let head_tree = repo.head().and_then(|h| h.peel_to_tree()).map_err(e)?;
    let mut walk = repo.revwalk().map_err(e)?;
    walk.set_sorting(git2::Sort::TOPOLOGICAL | git2::Sort::TIME)
        .map_err(e)?;
    walk.push_head().map_err(e)?;
    let mut out: Vec<DeletedNote> = Vec::new();
    for oid in walk.take(commits) {
        let commit = repo.find_commit(oid.map_err(e)?).map_err(e)?;
        let Some(parent) = commit.parents().next() else {
            continue;
        };
        let diff = repo
            .diff_tree_to_tree(
                Some(&parent.tree().map_err(e)?),
                Some(&commit.tree().map_err(e)?),
                None,
            )
            .map_err(e)?;
        for d in diff.deltas() {
            if d.status() != git2::Delta::Deleted {
                continue;
            }
            let Some(path) = d.old_file().path().and_then(Path::to_str) else {
                continue;
            };
            let is_note = path.to_lowercase().ends_with(".md");
            if !is_note || blob_id(&head_tree, path).is_some() || out.iter().any(|n| n.path == path)
            {
                continue;
            }
            out.push(DeletedNote {
                path: path.to_owned(),
                id: commit.id().to_string(),
                parent: parent.id().to_string(),
                author: commit.author().name().unwrap_or("").to_owned(),
                time: commit.time().seconds(),
                message: commit.summary().ok().flatten().unwrap_or("").to_owned(),
            });
        }
    }
    Ok(out)
}

/// A note that one of the latest commits added or changed, with that commit.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RecentNote {
    /// Vault-relative path of the note.
    pub path: String,
    pub id: String,
    pub author: String,
    /// Seconds since the epoch.
    pub time: i64,
    pub message: String,
}

/// The Markdown notes that the last `commits` commits (newest first) added or changed and that
/// exist in HEAD, each once at its newest change, at most `limit` of them.
pub fn recent_notes(root: &Path, commits: usize, limit: usize) -> Result<Vec<RecentNote>, String> {
    let Some(backend) = Git2Backend::open(root) else {
        return Ok(vec![]);
    };
    let repo = &backend.repo;
    if repo.head().is_err() {
        return Ok(vec![]);
    }
    let mut walk = repo.revwalk().map_err(e)?;
    walk.set_sorting(git2::Sort::TOPOLOGICAL | git2::Sort::TIME)
        .map_err(e)?;
    walk.push_head().map_err(e)?;
    let mut out: Vec<RecentNote> = Vec::new();
    for oid in walk.take(commits) {
        let commit = repo.find_commit(oid.map_err(e)?).map_err(e)?;
        let parent_tree = match commit.parents().next() {
            Some(p) => Some(p.tree().map_err(e)?),
            None => None,
        };
        let diff = repo
            .diff_tree_to_tree(parent_tree.as_ref(), Some(&commit.tree().map_err(e)?), None)
            .map_err(e)?;
        for d in diff.deltas() {
            if d.status() == git2::Delta::Deleted {
                continue;
            }
            let Some(path) = d.new_file().path().and_then(Path::to_str) else {
                continue;
            };
            if !path.to_lowercase().ends_with(".md") || out.iter().any(|n| n.path == path) {
                continue;
            }
            out.push(RecentNote {
                path: path.to_owned(),
                id: commit.id().to_string(),
                author: commit.author().name().unwrap_or("").to_owned(),
                time: commit.time().seconds(),
                message: commit.summary().ok().flatten().unwrap_or("").to_owned(),
            });
        }
    }
    // A note a later commit deleted is not in HEAD; the trash lists it.
    let head_tree = repo.head().and_then(|h| h.peel_to_tree()).map_err(e)?;
    out.retain(|n| blob_id(&head_tree, &n.path).is_some());
    out.truncate(limit);
    Ok(out)
}

/// The Markdown notes that differ between the commit `from` and `to` (HEAD when `None`):
/// added, modified and deleted ones, sorted by path (#107). Renames show as a delete and an add.
pub fn changes_between(
    root: &Path,
    from: &str,
    to: Option<&str>,
) -> Result<Vec<GitChange>, String> {
    let backend =
        Git2Backend::open(root).ok_or_else(|| "the vault is not a Git repository".to_string())?;
    notes_changed(&backend.repo, from, to.unwrap_or("HEAD"))
}

pub(crate) fn notes_changed(
    repo: &git2::Repository,
    from: &str,
    to: &str,
) -> Result<Vec<GitChange>, String> {
    let tree_of = |rev: &str| {
        repo.revparse_single(rev)
            .and_then(|o| o.peel_to_commit())
            .and_then(|c| c.tree())
            .map_err(e)
    };
    let old = tree_of(from)?;
    let new = tree_of(to)?;
    let diff = repo
        .diff_tree_to_tree(Some(&old), Some(&new), None)
        .map_err(e)?;
    let mut out: Vec<GitChange> = Vec::new();
    for d in diff.deltas() {
        let kind = match d.status() {
            git2::Delta::Added => ChangeKind::Added,
            git2::Delta::Deleted => ChangeKind::Deleted,
            git2::Delta::Modified | git2::Delta::Typechange => ChangeKind::Modified,
            _ => continue,
        };
        let file = if kind == ChangeKind::Deleted {
            d.old_file()
        } else {
            d.new_file()
        };
        let Some(path) = file.path().and_then(Path::to_str) else {
            continue;
        };
        if path.to_lowercase().ends_with(".md") {
            out.push(GitChange {
                path: path.to_owned(),
                kind,
                untracked: false,
                pair: None,
            });
        }
    }
    out.sort_by(|a, b| a.path.cmp(&b.path));
    Ok(out)
}

/// The newest commit (id) reachable from HEAD that is at or before `secs` (seconds since the
/// epoch); `None` when the history starts later (#107).
pub fn rev_at(root: &Path, secs: i64) -> Result<Option<String>, String> {
    let Some(backend) = Git2Backend::open(root) else {
        return Ok(None);
    };
    let repo = &backend.repo;
    if repo.head().is_err() {
        return Ok(None);
    }
    let mut walk = repo.revwalk().map_err(e)?;
    walk.set_sorting(git2::Sort::TIME).map_err(e)?;
    walk.push_head().map_err(e)?;
    for oid in walk {
        let commit = repo.find_commit(oid.map_err(e)?).map_err(e)?;
        if commit.time().seconds() <= secs {
            return Ok(Some(commit.id().to_string()));
        }
    }
    Ok(None)
}

/// One commit of the vault log, for the version picker (#321).
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VaultCommit {
    pub id: String,
    pub author: String,
    /// Seconds since the epoch.
    pub time: i64,
    /// First line of the message.
    pub message: String,
}

/// The commits reachable from HEAD, newest first; skips `offset` and returns at most `limit`.
pub fn vault_log(root: &Path, offset: usize, limit: usize) -> Result<Vec<VaultCommit>, String> {
    let Some(backend) = Git2Backend::open(root) else {
        return Ok(vec![]);
    };
    let repo = &backend.repo;
    if repo.head().is_err() {
        return Ok(vec![]);
    }
    let mut walk = repo.revwalk().map_err(e)?;
    walk.set_sorting(git2::Sort::TOPOLOGICAL | git2::Sort::TIME)
        .map_err(e)?;
    walk.push_head().map_err(e)?;
    let mut out = Vec::new();
    for oid in walk.skip(offset).take(limit) {
        let commit = repo.find_commit(oid.map_err(e)?).map_err(e)?;
        out.push(VaultCommit {
            id: commit.id().to_string(),
            author: commit.author().name().unwrap_or("").to_owned(),
            time: commit.time().seconds(),
            message: commit.summary().ok().flatten().unwrap_or("").to_owned(),
        });
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::git::test_support::{commit_file, repo_with_commit, temp};
    use crate::git::*;
    use std::fs;
    use std::time::{SystemTime, UNIX_EPOCH};

    #[test]
    fn changes_between_lists_added_modified_deleted_notes() {
        let (dir, backend) = repo_with_commit("range");
        commit_file(&dir, &backend, "gone.md", "bye", "add gone");
        let from = backend.repo.head().unwrap().target().unwrap().to_string();
        fs::write(dir.join("a.md"), "changed").unwrap();
        fs::write(dir.join("new.md"), "n").unwrap();
        fs::write(dir.join("img.png"), "x").unwrap();
        fs::remove_file(dir.join("gone.md")).unwrap();
        backend.commit(Some("many"), None).unwrap();
        let c = changes_between(&dir, &from, None).unwrap();
        let got: Vec<(&str, ChangeKind)> = c.iter().map(|c| (c.path.as_str(), c.kind)).collect();
        assert_eq!(
            got,
            vec![
                ("a.md", ChangeKind::Modified),
                ("gone.md", ChangeKind::Deleted),
                ("new.md", ChangeKind::Added),
            ]
        );
        assert!(changes_between(&dir, "HEAD", None).unwrap().is_empty());
        assert!(changes_between(&dir, "nope", None).is_err());
    }

    #[test]
    fn rev_at_finds_the_newest_commit_before_a_time() {
        let (dir, backend) = repo_with_commit("rev-at");
        let head = backend.repo.head().unwrap().target().unwrap().to_string();
        let now = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_secs() as i64;
        assert_eq!(rev_at(&dir, now + 60).unwrap(), Some(head));
        assert_eq!(rev_at(&dir, now - 86_400).unwrap(), None);
    }

    #[test]
    fn vault_log_lists_the_commits_newest_first_and_pages() {
        let (dir, backend) = repo_with_commit("vault-log");
        commit_file(&dir, &backend, "b.md", "b", "second");
        commit_file(&dir, &backend, "c.md", "c", "third");
        let all = vault_log(&dir, 0, 10).unwrap();
        assert_eq!(all.len(), 3);
        assert_eq!(all[0].message, "third");
        assert_eq!(all[1].message, "second");
        assert!(!all[0].id.is_empty());
        let page = vault_log(&dir, 1, 1).unwrap();
        assert_eq!(page, vec![all[1].clone()]);
        assert!(vault_log(&dir, 5, 10).unwrap().is_empty());
        let none = temp("vault-log-none");
        assert!(vault_log(&none, 0, 10).unwrap().is_empty());
        let _ = fs::remove_dir_all(dir);
        let _ = fs::remove_dir_all(none);
    }

    #[test]
    fn recent_notes_lists_changed_notes_once_newest_first() {
        let (dir, backend) = repo_with_commit("recent");
        commit_file(&dir, &backend, "b.md", "b", "add b");
        commit_file(&dir, &backend, "gone.md", "g", "add gone");
        commit_file(&dir, &backend, "img.png", "x", "add img");
        commit_file(&dir, &backend, "b.md", "b2", "edit b");
        fs::remove_file(dir.join("gone.md")).unwrap();
        backend.commit(Some("delete"), None).unwrap();
        let r = recent_notes(&dir, 10, 10).unwrap();
        let paths: Vec<&str> = r.iter().map(|n| n.path.as_str()).collect();
        assert_eq!(paths, vec!["b.md", "a.md"]);
        assert_eq!(r[0].message, "edit b");
        assert_eq!(recent_notes(&dir, 10, 1).unwrap().len(), 1);
        assert_eq!(recent_notes(&dir, 1, 10).unwrap().len(), 0);
        let none = temp("recent-none");
        assert!(recent_notes(&none, 10, 10).unwrap().is_empty());
        let _ = fs::remove_dir_all(dir);
        let _ = fs::remove_dir_all(none);
    }

    #[test]
    fn deleted_notes_lists_recent_deletions_not_restored() {
        let (dir, backend) = repo_with_commit("deleted");
        commit_file(&dir, &backend, "gone.md", "bye", "add gone");
        commit_file(&dir, &backend, "back.md", "again", "add back");
        commit_file(&dir, &backend, "img.png", "x", "add img");
        for n in ["gone.md", "back.md", "img.png"] {
            fs::remove_file(dir.join(n)).unwrap();
        }
        backend.commit(Some("delete"), None).unwrap();
        commit_file(&dir, &backend, "back.md", "again", "restore back");
        let d = deleted_notes(&dir, 10).unwrap();
        assert_eq!(d.len(), 1);
        assert_eq!(d[0].path, "gone.md");
        assert_eq!(d[0].message, "delete");
        assert_eq!(
            note_version(&dir, "gone.md", Some(&d[0].parent)).unwrap(),
            "bye"
        );
        // Only the last commits count: the deletion is two commits back.
        assert!(deleted_notes(&dir, 1).unwrap().is_empty());
        assert_eq!(deleted_notes(&dir, 2).unwrap().len(), 1);
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn deleted_notes_is_empty_without_a_repository() {
        let dir = temp("deleted-none");
        assert!(deleted_notes(&dir, 10).unwrap().is_empty());
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn history_lists_the_commits_of_a_note_newest_first() {
        let (dir, backend) = repo_with_commit("hist");
        commit_file(&dir, &backend, "b.md", "other", "other note");
        commit_file(&dir, &backend, "a.md", "a2", "edit a");
        let h = note_history(&dir, "a.md", 0, 10).unwrap();
        let msgs: Vec<&str> = h.iter().map(|x| x.message.as_str()).collect();
        assert_eq!(msgs, ["edit a", "init"]);
        assert_eq!(h[0].author, "Config Author");
        assert_eq!(h[1].parent, None);
        let before = h[0].parent.as_deref().unwrap();
        assert_eq!(note_version(&dir, "a.md", Some(before)).unwrap(), "a");
        assert_eq!(note_version(&dir, "a.md", Some(&h[1].id)).unwrap(), "a");
        assert_eq!(note_version(&dir, "a.md", Some(&h[0].id)).unwrap(), "a2");
        assert_eq!(note_version(&dir, "a.md", None).unwrap(), "a2");
        assert_eq!(note_version(&dir, "nope.md", Some("HEAD")).unwrap(), "");
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn history_follows_a_rename() {
        let (dir, backend) = repo_with_commit("rename");
        let long = "line one\nline two\nline three\nline four\n";
        commit_file(&dir, &backend, "a.md", long, "write a");
        fs::rename(dir.join("a.md"), dir.join("sub-b.md")).unwrap();
        backend.commit(Some("rename"), None).unwrap();
        commit_file(
            &dir,
            &backend,
            "sub-b.md",
            &format!("{long}five\n"),
            "edit b",
        );
        let h = note_history(&dir, "sub-b.md", 0, 10).unwrap();
        let msgs: Vec<&str> = h.iter().map(|x| x.message.as_str()).collect();
        assert_eq!(msgs, ["edit b", "rename", "write a", "init"]);
        assert_eq!(h[0].path, "sub-b.md");
        assert_eq!(h[1].path, "sub-b.md");
        assert_eq!(h[1].parent_path, "a.md");
        assert_eq!(h[2].path, "a.md");
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn history_pages_and_handles_500_commits() {
        let (dir, backend) = repo_with_commit("many");
        for i in 0..499 {
            commit_file(&dir, &backend, "a.md", &format!("v{i}"), &format!("c{i}"));
        }
        let start = std::time::Instant::now();
        let all = note_history(&dir, "a.md", 0, 1000).unwrap();
        assert!(start.elapsed().as_secs_f64() < 1.0, "{:?}", start.elapsed());
        assert_eq!(all.len(), 500);
        let page = note_history(&dir, "a.md", 100, 50).unwrap();
        assert_eq!(page.len(), 50);
        assert_eq!(page[0], all[100]);
        assert!(note_history(&dir, "a.md", 500, 50).unwrap().is_empty());
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn history_of_a_folder_without_repository_is_empty() {
        let dir = temp("hist-none");
        assert!(note_history(&dir, "a.md", 0, 10).unwrap().is_empty());
        assert!(note_version(&dir, "a.md", Some("HEAD")).is_err());
        let _ = fs::remove_dir_all(dir);
    }
}
