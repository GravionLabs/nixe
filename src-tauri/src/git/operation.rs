//! Structural operations of the vault (#241): their commits, Undo, and the discard and restore of
//! a note.

use std::path::Path;

use git2::{Repository, Signature};
use serde::Serialize;

use super::commit::vault_commit;
use super::status::kind_of;
use super::{e, Git2Backend, GitBackend, Identity};

/// Trailer of a commit that one structural operation wrote (#241): `Nixe-Operation: rename`.
const OPERATION_TRAILER: &str = "Nixe-Operation";
/// Trailer of the commit that undid an operation: `Nixe-Undo: <id of the undone commit>`.
const UNDO_TRAILER: &str = "Nixe-Undo";
/// Trailer of the input commit of a script branch (ADR 0011): `Nixe-Script-Input: <path>`.
pub(crate) const SCRIPT_INPUT_TRAILER: &str = "Nixe-Script-Input";
/// How far back the last operation is looked for.
const OPERATION_WALK: usize = 200;

pub(super) fn trailer<'a>(message: &'a str, key: &str) -> Option<&'a str> {
    message
        .lines()
        .rev()
        .find_map(|l| l.strip_prefix(key)?.strip_prefix(": "))
        .map(str::trim)
}

/// A commit that one operation of the vault wrote.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Operation {
    pub id: String,
    /// `rename`, `move`, `delete`, `merge` or `extract`.
    pub kind: String,
    /// First line of the message, e.g. `rename: A -> B, links in 9 notes`.
    pub message: String,
}

pub(super) fn operation_of(commit: &git2::Commit) -> Option<Operation> {
    let message = commit.message().ok()?;
    Some(Operation {
        id: commit.id().to_string(),
        kind: trailer(message, OPERATION_TRAILER)?.to_owned(),
        message: commit.summary().ok().flatten().unwrap_or("").to_owned(),
    })
}

/// Commits the open changes so that the next commit holds nothing but one operation. Nothing
/// to commit is fine. `false` when the vault is no Git repository.
pub fn checkpoint(root: &Path, reason: &str, fallback: Option<&Identity>) -> Result<bool, String> {
    let Some(backend) = Git2Backend::open(root) else {
        return Ok(false);
    };
    match backend.commit(Some(&format!("checkpoint before {reason}")), fallback) {
        Ok(_) => {}
        Err(m) if m == "nothing to commit" => {}
        Err(m) => return Err(format!("could not commit before the {reason}: {m}")),
    }
    Ok(true)
}

/// Commits the changes of one operation: `summary` is the first line, the trailer marks it.
/// Nothing to commit is fine.
pub fn commit_operation(
    root: &Path,
    kind: &str,
    summary: &str,
    fallback: Option<&Identity>,
) -> Result<(), String> {
    let message = format!("{summary}\n\n{OPERATION_TRAILER}: {kind}\n");
    match vault_commit(root, Some(&message), fallback) {
        Ok(_) => Ok(()),
        Err(m) if m == "nothing to commit" => Ok(()),
        Err(m) => Err(m),
    }
}

/// Like `commit_operation`, but only the notes at `paths` go into the commit; the other open
/// changes stay open. Nothing to commit is fine.
pub fn commit_operation_paths(
    root: &Path,
    kind: &str,
    summary: &str,
    paths: &[String],
    fallback: Option<&Identity>,
) -> Result<(), String> {
    let message = format!("{summary}\n\n{OPERATION_TRAILER}: {kind}\n");
    match super::commit::vault_commit_paths(root, paths, Some(&message), fallback) {
        Ok(_) => Ok(()),
        Err(m) if m == "nothing to commit" => Ok(()),
        Err(m) => Err(m),
    }
}

/// The newest operation commit that is not undone yet; `None` without Git or operations.
pub fn last_operation(root: &Path) -> Result<Option<Operation>, String> {
    let Some(backend) = Git2Backend::open(root) else {
        return Ok(None);
    };
    let repo = &backend.repo;
    if repo.head().is_err() {
        return Ok(None);
    }
    let mut walk = repo.revwalk().map_err(e)?;
    walk.set_sorting(git2::Sort::TOPOLOGICAL | git2::Sort::TIME)
        .map_err(e)?;
    walk.push_head().map_err(e)?;
    let mut undone = std::collections::HashSet::new();
    for oid in walk.take(OPERATION_WALK) {
        let commit = repo.find_commit(oid.map_err(e)?).map_err(e)?;
        if let Some(id) = commit.message().ok().and_then(|m| trailer(m, UNDO_TRAILER)) {
            undone.insert(id.to_owned());
        }
        if let Some(op) = operation_of(&commit) {
            if !undone.contains(&op.id) {
                return Ok(Some(op));
            }
        }
    }
    Ok(None)
}

/// Reverts the last operation as a new commit, also when edits came after it. Open changes
/// are committed first. A revert that conflicts is refused and changes nothing.
pub fn undo_operation(root: &Path, fallback: Option<&Identity>) -> Result<Operation, String> {
    let backend =
        Git2Backend::open(root).ok_or_else(|| "the vault is not a Git repository".to_string())?;
    let op = last_operation(root)?.ok_or_else(|| "no vault operation to undo".to_string())?;
    let repo = &backend.repo;
    let target = repo
        .find_commit(git2::Oid::from_str(&op.id).map_err(e)?)
        .map_err(e)?;
    let refused = || {
        format!(
            "cannot undo \"{}\": later changes conflict with it, nothing was changed",
            op.message
        )
    };
    let conflicts = |head: &git2::Commit| -> Result<git2::Index, String> {
        let index = repo.revert_commit(&target, head, 0, None).map_err(e)?;
        if index.has_conflicts() {
            return Err(refused());
        }
        Ok(index)
    };
    // Refuse before the open changes are committed.
    let head = repo.head().and_then(|h| h.peel_to_commit()).map_err(e)?;
    conflicts(&head)?;
    checkpoint(root, "undo", fallback)?;
    let head = repo.head().and_then(|h| h.peel_to_commit()).map_err(e)?;
    let mut index = conflicts(&head)?;
    let tree = repo
        .find_tree(index.write_tree_to(repo).map_err(e)?)
        .map_err(e)?;
    let sig = match repo.signature() {
        Ok(sig) => sig,
        Err(_) => {
            let id = fallback
                .filter(|i| !i.name.trim().is_empty() && !i.email.trim().is_empty())
                .ok_or(
                    "no author: set user.name and user.email in the Git config or in the settings",
                )?;
            Signature::now(id.name.trim(), id.email.trim()).map_err(e)?
        }
    };
    let message = format!("undo: {}\n\n{UNDO_TRAILER}: {}\n", op.message, op.id);
    repo.commit(Some("HEAD"), &sig, &sig, &message, &tree, &[&head])
        .map_err(e)?;
    let mut checkout = git2::build::CheckoutBuilder::new();
    checkout.force();
    repo.checkout_head(Some(&mut checkout)).map_err(e)?;
    Ok(op)
}

/// Commits only `rel` (its file as it is now, or its removal) and nothing else of the open
/// changes. `false` when that changes nothing in the tree.
fn commit_path(
    repo: &Repository,
    rel: &Path,
    message: &str,
    fallback: Option<&Identity>,
) -> Result<bool, String> {
    let workdir = repo.workdir().ok_or("the vault has no working folder")?;
    let mut index = repo.index().map_err(e)?;
    if workdir.join(rel).is_file() {
        index.add_path(rel).map_err(e)?;
    } else {
        // A path that is not in the index is already gone.
        let _ = index.remove_path(rel);
    }
    index.write().map_err(e)?;
    let tree = repo.find_tree(index.write_tree().map_err(e)?).map_err(e)?;
    let parent = repo.head().ok().and_then(|h| h.peel_to_commit().ok());
    if parent.as_ref().is_some_and(|p| p.tree_id() == tree.id()) {
        return Ok(false);
    }
    let sig = match repo.signature() {
        Ok(sig) => sig,
        Err(_) => {
            let id = fallback
                .filter(|i| !i.name.trim().is_empty() && !i.email.trim().is_empty())
                .ok_or(
                    "no author: set user.name and user.email in the Git config or in the settings",
                )?;
            Signature::now(id.name.trim(), id.email.trim()).map_err(e)?
        }
    };
    let parents: Vec<&git2::Commit> = parent.iter().collect();
    repo.commit(Some("HEAD"), &sig, &sig, message, &tree, &parents)
        .map_err(e)?;
    Ok(true)
}

/// Takes the changes of one note back (#319): a changed or deleted note gets its saved version
/// again, a new note is removed. Only this note is committed: first as it is now, then the
/// discard as one operation commit, so Undo brings the discarded state back. The other open
/// changes stay open. A rename shows as a deleted old path and a new path; each is discarded on
/// its own.
pub fn discard_note(
    root: &Path,
    path: &str,
    fallback: Option<&Identity>,
) -> Result<Operation, String> {
    let rel = Path::new(path);
    let plain = !path.is_empty()
        && rel
            .components()
            .all(|c| matches!(c, std::path::Component::Normal(_)))
        && rel.components().next().map(|c| c.as_os_str()) != Some(std::ffi::OsStr::new(".git"));
    if !plain {
        return Err(format!("not a note of the vault: {path}"));
    }
    let backend =
        Git2Backend::open(root).ok_or_else(|| "the vault is not a Git repository".to_string())?;
    let repo = &backend.repo;
    let status = repo.status_file(rel).map_err(e)?;
    if kind_of(status).is_none() {
        return Err(format!("{path} has no changes to discard"));
    }
    // The saved version, read before anything is committed.
    let saved: Option<Vec<u8>> = match repo.head().and_then(|h| h.peel_to_tree()) {
        Ok(tree) => match tree.get_path(rel) {
            Ok(entry) => Some(repo.find_blob(entry.id()).map_err(e)?.content().to_vec()),
            Err(_) => None,
        },
        Err(_) => None,
    };
    commit_path(repo, rel, "checkpoint before discard", fallback)?;
    let file = root.join(rel);
    let summary = match &saved {
        Some(bytes) => {
            if let Some(dir) = file.parent() {
                std::fs::create_dir_all(dir).map_err(|err| err.to_string())?;
            }
            std::fs::write(&file, bytes).map_err(|err| err.to_string())?;
            format!("discard changes: {path}")
        }
        None => {
            match std::fs::remove_file(&file) {
                Ok(()) => {}
                Err(err) if err.kind() == std::io::ErrorKind::NotFound => {}
                Err(err) => return Err(err.to_string()),
            }
            // Folders that only held this note go with it (remove_dir fails on a used one).
            let mut dir = file.parent();
            while let Some(d) = dir.filter(|d| *d != root) {
                if std::fs::remove_dir(d).is_err() {
                    break;
                }
                dir = d.parent();
            }
            format!("discard new note: {path}")
        }
    };
    let message = format!("{summary}\n\n{OPERATION_TRAILER}: discard\n");
    commit_path(repo, rel, &message, fallback)?;
    last_operation(root)?.ok_or_else(|| "the discard was not recorded".to_string())
}

/// Puts an older version of a note back (#324): the open state of the note is committed first
/// (the current version stays in the history), then the content of `revision` is written and
/// committed as one operation commit, so Undo brings the replaced version back. `from` is the
/// path of the note in `revision` (it differs after a rename). Other open changes stay open.
pub fn restore_note(
    root: &Path,
    path: &str,
    from: &str,
    revision: &str,
    fallback: Option<&Identity>,
) -> Result<Operation, String> {
    let plain = |p: &str| {
        let rel = Path::new(p);
        !p.is_empty()
            && rel
                .components()
                .all(|c| matches!(c, std::path::Component::Normal(_)))
            && rel.components().next().map(|c| c.as_os_str()) != Some(std::ffi::OsStr::new(".git"))
    };
    if !plain(path) || !plain(from) {
        return Err(format!("not a note of the vault: {path}"));
    }
    let rel = Path::new(path);
    let backend =
        Git2Backend::open(root).ok_or_else(|| "the vault is not a Git repository".to_string())?;
    let repo = &backend.repo;
    let tree = repo
        .revparse_single(revision)
        .and_then(|o| o.peel_to_commit())
        .and_then(|c| c.tree())
        .map_err(e)?;
    let entry = tree
        .get_path(Path::new(from))
        .map_err(|_| format!("{from} does not exist in {revision}"))?;
    let bytes = repo.find_blob(entry.id()).map_err(e)?.content().to_vec();
    commit_path(repo, rel, "checkpoint before restore", fallback)?;
    let file = root.join(rel);
    if let Some(dir) = file.parent() {
        std::fs::create_dir_all(dir).map_err(|err| err.to_string())?;
    }
    std::fs::write(&file, bytes).map_err(|err| err.to_string())?;
    let short: String = revision.chars().take(7).collect();
    let message = format!("restore: {path} to {short}\n\n{OPERATION_TRAILER}: restore\n");
    if !commit_path(repo, rel, &message, fallback)? {
        return Err("the note already has this version".to_string());
    }
    last_operation(root)?.ok_or_else(|| "the restore was not recorded".to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::git::test_support::{commit_file, repo_with_commit, temp};
    use crate::git::*;
    use std::fs;
    use std::path::Path;

    fn changes_of(dir: &Path) -> Vec<(String, ChangeKind)> {
        vault_status(dir)
            .unwrap()
            .unwrap()
            .changes
            .into_iter()
            .map(|c| (c.path, c.kind))
            .collect()
    }

    #[test]
    fn an_operation_of_paths_commits_only_them_and_undo_takes_it_back() {
        let (dir, backend) = repo_with_commit("op-paths");
        fs::write(dir.join("b.md"), "b").unwrap();
        backend.commit(Some("add b"), None).unwrap();
        fs::write(dir.join("a.md"), "a2").unwrap();
        fs::write(dir.join("b.md"), "b2").unwrap();
        commit_operation_paths(&dir, "tags", "tags: x -> y", &["a.md".to_owned()], None).unwrap();
        let op = last_operation(&dir).unwrap().unwrap();
        assert_eq!(
            (op.kind.as_str(), op.message.as_str()),
            ("tags", "tags: x -> y")
        );
        // `b.md` stays open.
        assert_eq!(changes_of(&dir).len(), 1);
        undo_operation(&dir, None).unwrap();
        assert_eq!(fs::read_to_string(dir.join("a.md")).unwrap(), "a");
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn restore_writes_an_older_version_keeps_the_current_one_and_undo_brings_it_back() {
        let (dir, backend) = repo_with_commit("restore-ver");
        let old = backend.repo.head().unwrap().peel_to_commit().unwrap().id();
        fs::write(dir.join("a.md"), "second").unwrap();
        backend.commit(Some("second"), None).unwrap();
        fs::write(dir.join("a.md"), "third, unsaved").unwrap();
        let op = restore_note(&dir, "a.md", "a.md", &old.to_string(), None).unwrap();
        assert_eq!(op.kind, "restore");
        assert_eq!(fs::read_to_string(dir.join("a.md")).unwrap(), "a");
        assert!(changes_of(&dir).is_empty());
        // The unsaved state was committed before, so it is in the history.
        let history = note_history(&dir, "a.md", 0, 10).unwrap();
        assert_eq!(history.len(), 4);
        undo_operation(&dir, None).unwrap();
        assert_eq!(
            fs::read_to_string(dir.join("a.md")).unwrap(),
            "third, unsaved"
        );
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn restore_refuses_a_bad_path_a_missing_version_and_the_same_content() {
        let (dir, backend) = repo_with_commit("restore-bad");
        let head = backend
            .repo
            .head()
            .unwrap()
            .peel_to_commit()
            .unwrap()
            .id()
            .to_string();
        assert!(restore_note(&dir, "../x.md", "a.md", &head, None).is_err());
        assert!(restore_note(&dir, "a.md", "nope.md", &head, None).is_err());
        assert!(restore_note(&dir, "a.md", "a.md", "deadbeef", None).is_err());
        assert!(restore_note(&dir, "a.md", "a.md", &head, None)
            .unwrap_err()
            .contains("already"));
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn discard_gives_a_changed_note_its_saved_version_and_undo_brings_the_edit_back() {
        let (dir, _backend) = repo_with_commit("discard-mod");
        fs::write(dir.join("a.md"), "edited").unwrap();
        let op = discard_note(&dir, "a.md", None).unwrap();
        assert_eq!(op.kind, "discard");
        assert_eq!(fs::read_to_string(dir.join("a.md")).unwrap(), "a");
        assert!(changes_of(&dir).is_empty());
        undo_operation(&dir, None).unwrap();
        assert_eq!(fs::read_to_string(dir.join("a.md")).unwrap(), "edited");
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn discard_removes_a_new_note_and_its_empty_folder_and_undo_restores_it() {
        let (dir, _backend) = repo_with_commit("discard-new");
        fs::create_dir_all(dir.join("sub/deep")).unwrap();
        fs::write(dir.join("sub/deep/n.md"), "new").unwrap();
        fs::write(dir.join("other.md"), "keep").unwrap();
        discard_note(&dir, "sub/deep/n.md", None).unwrap();
        assert!(!dir.join("sub").exists());
        // The other open change stays.
        assert_eq!(fs::read_to_string(dir.join("other.md")).unwrap(), "keep");
        assert_eq!(
            changes_of(&dir),
            [("other.md".to_string(), ChangeKind::Added)]
        );
        undo_operation(&dir, None).unwrap();
        assert_eq!(
            fs::read_to_string(dir.join("sub/deep/n.md")).unwrap(),
            "new"
        );
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn discard_restores_a_deleted_note_also_in_a_removed_folder() {
        let (dir, backend) = repo_with_commit("discard-del");
        fs::create_dir_all(dir.join("old")).unwrap();
        commit_file(&dir, &backend, "old/d.md", "deleted text", "add d");
        fs::remove_dir_all(dir.join("old")).unwrap();
        assert_eq!(
            changes_of(&dir),
            [("old/d.md".to_string(), ChangeKind::Deleted)]
        );
        discard_note(&dir, "old/d.md", None).unwrap();
        assert_eq!(
            fs::read_to_string(dir.join("old/d.md")).unwrap(),
            "deleted text"
        );
        assert!(changes_of(&dir).is_empty());
        undo_operation(&dir, None).unwrap();
        assert!(!dir.join("old/d.md").exists());
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn discard_handles_the_two_sides_of_a_rename_one_at_a_time() {
        let (dir, _backend) = repo_with_commit("discard-rename");
        fs::rename(dir.join("a.md"), dir.join("b.md")).unwrap();
        let seen = changes_of(&dir);
        assert_eq!(
            seen,
            [
                ("a.md".to_string(), ChangeKind::Deleted),
                ("b.md".to_string(), ChangeKind::Added)
            ]
        );
        // The new name goes away, the old note stays deleted.
        discard_note(&dir, "b.md", None).unwrap();
        assert!(!dir.join("b.md").exists());
        assert_eq!(
            changes_of(&dir),
            [("a.md".to_string(), ChangeKind::Deleted)]
        );
        // The old name comes back.
        discard_note(&dir, "a.md", None).unwrap();
        assert_eq!(fs::read_to_string(dir.join("a.md")).unwrap(), "a");
        assert!(changes_of(&dir).is_empty());
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn discard_refuses_unchanged_notes_and_paths_outside_the_vault() {
        let (dir, _backend) = repo_with_commit("discard-refuse");
        assert!(discard_note(&dir, "a.md", None)
            .unwrap_err()
            .contains("no changes"));
        for bad in ["", "../x.md", "/etc/passwd", ".git/config", "sub/../a.md"] {
            assert!(discard_note(&dir, bad, None).is_err(), "{bad}");
        }
        let plain = temp("discard-nogit");
        assert!(discard_note(&plain, "a.md", None)
            .unwrap_err()
            .contains("not a Git repository"));
        let _ = fs::remove_dir_all(dir);
        let _ = fs::remove_dir_all(plain);
    }
}
