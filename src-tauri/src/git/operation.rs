//! Structural operations of the vault (#241): their commits, Undo, and the discard and restore of
//! a note.

use std::path::Path;

use git2::Repository;
use serde::Serialize;

use super::commit::{commit_only, vault_commit};
use super::status::kind_of;
use super::{e, write_failed, Git2Backend, GitBackend, Identity};
use crate::command_error::{CommandError, ErrorCode};

/// Trailer of a commit that one structural operation wrote (#241): `Nixe-Operation: rename`.
const OPERATION_TRAILER: &str = "Nixe-Operation";
/// Trailer of the commit that undid an operation: `Nixe-Undo: <id of the undone commit>`.
const UNDO_TRAILER: &str = "Nixe-Undo";
/// Trailer with an id of the operation that does not depend on the commit id (#1592): an
/// operation and its undo both carry it, so the undo still matches after a rebase gave both
/// commits new ids. Older commits lack it and match by the commit id of `Nixe-Undo`.
const OPERATION_ID_TRAILER: &str = "Nixe-Operation-Id";
/// Trailer of the input commit of a script branch (ADR 0011): `Nixe-Script-Input: <path>`.
pub(crate) const SCRIPT_INPUT_TRAILER: &str = "Nixe-Script-Input";
/// How often Undo starts over while its notes are saved, before it gives up.
const UNDO_ATTEMPTS: u32 = 5;
/// How far back the last operation is looked for.
const OPERATION_WALK: usize = 200;

pub(super) fn trailer<'a>(message: &'a str, key: &str) -> Option<&'a str> {
    message
        .lines()
        .rev()
        .find_map(|l| l.strip_prefix(key)?.strip_prefix(": "))
        .map(str::trim)
}

/// A new random operation id: 16 hex digits.
fn new_operation_id() -> String {
    use std::hash::{BuildHasher, Hasher};
    let mut hasher = std::collections::hash_map::RandomState::new().build_hasher();
    let nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or_default();
    hasher.write_u128(nanos);
    format!("{:016x}", hasher.finish())
}

/// The message of an operation commit: `summary`, then the kind and a new operation id.
fn operation_message(summary: &str, kind: &str) -> String {
    format!(
        "{summary}\n\n{OPERATION_TRAILER}: {kind}\n{OPERATION_ID_TRAILER}: {}\n",
        new_operation_id()
    )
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
pub fn checkpoint(
    root: &Path,
    reason: &str,
    fallback: Option<&Identity>,
) -> Result<bool, CommandError> {
    super::lock::locked(root, || {
        checkpoint_locked(root, reason, fallback)?;
        Ok(Git2Backend::open(root).is_some())
    })
}

fn checkpoint_locked(
    root: &Path,
    reason: &str,
    fallback: Option<&Identity>,
) -> Result<Option<git2::Oid>, CommandError> {
    let Some(backend) = Git2Backend::open(root) else {
        return Ok(None);
    };
    match backend.commit(Some(&format!("checkpoint before {reason}")), fallback) {
        Ok(id) => git2::Oid::from_str(&id).map(Some).map_err(e),
        Err(m) if m.code == ErrorCode::NothingToSave => Ok(None),
        Err(m) => Err(m.prefixed(&format!("could not commit before the {reason}: "))),
    }
}

/// Commits the changes of one operation: `summary` is the first line, the trailer marks it.
/// Returns the operation of the commit; `None` when there was nothing to commit (a change to
/// ignored files only), so there is nothing to undo.
pub fn commit_operation(
    root: &Path,
    kind: &str,
    summary: &str,
    fallback: Option<&Identity>,
) -> Result<Option<Operation>, CommandError> {
    let message = operation_message(summary, kind);
    // `vault_commit` takes the lock of the vault.
    committed(root, vault_commit(root, Some(&message), fallback))
}

/// The operation of the commit that was just made; `None` when there was nothing to commit.
fn committed(
    root: &Path,
    commit: Result<String, CommandError>,
) -> Result<Option<Operation>, CommandError> {
    let id = match commit {
        Ok(id) => git2::Oid::from_str(&id).map_err(e)?,
        Err(m) if m.code == ErrorCode::NothingToSave => return Ok(None),
        Err(m) => return Err(m),
    };
    let repo = Git2Backend::open_vault(root)?.repo;
    let commit = repo.find_commit(id).map_err(e)?;
    Ok(operation_of(&commit))
}

/// Like `commit_operation`, but only the notes at `paths` go into the commit; the other open
/// changes stay open. Nothing to commit is fine.
pub fn commit_operation_paths(
    root: &Path,
    kind: &str,
    summary: &str,
    paths: &[String],
    fallback: Option<&Identity>,
) -> Result<Option<Operation>, CommandError> {
    let message = operation_message(summary, kind);
    let commit = super::commit::vault_commit_paths(root, paths, Some(&message), fallback);
    committed(root, commit)
}

/// The newest operation commit that is not undone yet; `None` without Git or operations.
pub fn last_operation(root: &Path) -> Result<Option<Operation>, CommandError> {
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
    // Undone operations by commit id (older undos) and by operation id (survives a rebase).
    let mut undone_commits = std::collections::HashSet::new();
    let mut undone_operations = std::collections::HashSet::new();
    for oid in walk.take(OPERATION_WALK) {
        let commit = repo.find_commit(oid.map_err(e)?).map_err(e)?;
        let message = commit.message().unwrap_or_default();
        if let Some(id) = trailer(message, UNDO_TRAILER) {
            undone_commits.insert(id.to_owned());
            if let Some(op_id) = trailer(message, OPERATION_ID_TRAILER) {
                undone_operations.insert(op_id.to_owned());
            }
        }
        if let Some(op) = operation_of(&commit) {
            let undone = undone_commits.contains(&op.id)
                || trailer(message, OPERATION_ID_TRAILER)
                    .is_some_and(|op_id| undone_operations.contains(op_id));
            if !undone {
                return Ok(Some(op));
            }
        }
    }
    Ok(None)
}

/// Reverts the last operation as a new commit, also when edits came after it. Open changes
/// are committed first. A revert that conflicts is refused and changes nothing. Notes may be
/// saved while this runs; none of them is reset (#1838): only a safe checkout brings the undo
/// to the working tree, and a save to a note of the operation starts the Undo over, as does a
/// commit made outside the app. A failed Undo leaves HEAD and the index where they were, unless
/// such a commit was made: then both stay.
pub fn undo_operation(root: &Path, fallback: Option<&Identity>) -> Result<Operation, CommandError> {
    super::lock::locked(root, || undo_locked(root, None, fallback))
}

/// Like [`undo_operation`], but only when the operation of the commit `id` is still the last
/// one; else it is refused (`not-last-operation`) and nothing changes.
pub fn undo_named_operation(
    root: &Path,
    id: &str,
    fallback: Option<&Identity>,
) -> Result<Operation, CommandError> {
    super::lock::locked(root, || undo_locked(root, Some(id), fallback))
}

/// Whether the commit `id` is `op`, also after a sync rebased it to a new commit id.
fn is_operation(repo: &Repository, op: &Operation, id: &str) -> bool {
    let operation_id = |id: &str| {
        let commit = repo.find_commit(git2::Oid::from_str(id).ok()?).ok()?;
        trailer(commit.message().ok()?, OPERATION_ID_TRAILER).map(str::to_owned)
    };
    op.id == id || operation_id(id).is_some_and(|named| operation_id(&op.id) == Some(named))
}

fn undo_locked(
    root: &Path,
    named: Option<&str>,
    fallback: Option<&Identity>,
) -> Result<Operation, CommandError> {
    let backend = Git2Backend::open_vault(root)?;
    let repo = &backend.repo;
    let last = last_operation(root)?;
    if let Some(id) = named {
        if !last.as_ref().is_some_and(|op| is_operation(repo, op, id)) {
            return Err(CommandError::coded(
                ErrorCode::NotLastOperation,
                "this is no longer the last operation, nothing was changed",
            ));
        }
    }
    let op = last.ok_or_else(|| CommandError::plain("no vault operation to undo"))?;
    let target = repo
        .find_commit(git2::Oid::from_str(&op.id).map_err(e)?)
        .map_err(e)?;
    // Refuse before the open changes are committed.
    let head = repo.head().and_then(|h| h.peel_to_commit()).map_err(e)?;
    revert(repo, &target, &head, &op)?;
    let original = head.id();
    let staged: Vec<_> = repo.index().map_err(e)?.iter().collect();
    // Where this Undo left HEAD: at the start, or at its last checkpoint. `None` once a
    // checkpoint lies on a commit that someone else made.
    let mut reached = Some(original);
    if let Err(err) = commit_undo(root, repo, &target, &op, fallback, &mut reached) {
        rewind(repo, original, reached, &staged).map_err(|undo| {
            CommandError::plain(format!("{err}; taking the checkpoint back failed: {undo}"))
        })?;
        return Err(err);
    }
    // Archive files are ignored by Git: the operation lists those it moved (#1839).
    let steps = crate::links::follow::steps_of(target.message().unwrap_or_default());
    crate::links::follow::undo_follow(root, &steps);
    Ok(op)
}

/// The tree of `head` without the changes of `target`, or the error that they conflict.
fn revert(
    repo: &Repository,
    target: &git2::Commit,
    head: &git2::Commit,
    op: &Operation,
) -> Result<git2::Index, CommandError> {
    let index = repo.revert_commit(target, head, 0, None).map_err(e)?;
    if index.has_conflicts() {
        return Err(CommandError::coded(
            ErrorCode::Conflict,
            format!(
                "cannot undo \"{}\": later changes conflict with it, nothing was changed",
                op.message
            ),
        ));
    }
    Ok(index)
}

/// Commits the open changes and the undo of `target` on them. A note of the operation that is
/// saved in between stops the checkout before it writes anything: the save is committed with a
/// new checkpoint and the undo starts over, also after a commit made meanwhile, at most `UNDO_ATTEMPTS` times.
fn commit_undo(
    root: &Path,
    repo: &Repository,
    target: &git2::Commit,
    op: &Operation,
    fallback: Option<&Identity>,
    reached: &mut Option<git2::Oid>,
) -> Result<(), CommandError> {
    for _ in 0..UNDO_ATTEMPTS {
        let made = checkpoint_locked(root, "undo", fallback)?;
        // The checkpoint wrote the index through another handle.
        repo.index().and_then(|mut i| i.read(true)).map_err(e)?;
        let head = repo.head().and_then(|h| h.peel_to_commit()).map_err(e)?;
        if let Some(made) = made {
            let parent = repo.find_commit(made).map_err(e)?.parent_id(0).ok();
            *reached = reached.filter(|r| parent == Some(*r)).map(|_| made);
        }
        let mut index = revert(repo, target, &head, op)?;
        let tree = repo
            .find_tree(index.write_tree_to(repo).map_err(e)?)
            .map_err(e)?;
        let sig = super::commit::signature(repo, fallback)?;
        let mut message = format!("undo: {}\n\n{UNDO_TRAILER}: {}\n", op.message, op.id);
        if let Some(op_id) = trailer(target.message().unwrap_or_default(), OPERATION_ID_TRAILER) {
            message.push_str(&format!("{OPERATION_ID_TRAILER}: {op_id}\n"));
        }
        // No branch points at it until the working tree holds it.
        let undo = repo
            .commit(None, &sig, &sig, &message, &tree, &[&head])
            .map_err(e)?;
        #[cfg(test)]
        probe::before_checkout();
        match crate::gitsync::checkout::move_branch(repo, head.id(), undo, "undo") {
            Err(err) if err.code() == git2::ErrorCode::Conflict => {}
            other => return other.map_err(e),
        }
    }
    Err(CommandError::coded(
        ErrorCode::Conflict,
        format!(
            "cannot undo \"{}\": its notes kept changing, nothing was changed, try again",
            op.message
        ),
    ))
}

/// Takes the checkpoints of a failed undo back: HEAD returns from `reached` to `original` and
/// the index to `staged`. The working tree stays, so what was saved is an open change again. A
/// commit that someone else made meanwhile, on top of the checkpoints (HEAD is not `reached`) or
/// below one (`reached` is `None`), stays, and then so do HEAD and the index.
fn rewind(
    repo: &Repository,
    original: git2::Oid,
    reached: Option<git2::Oid>,
    staged: &[git2::IndexEntry],
) -> Result<(), git2::Error> {
    let Some(reached) = reached else {
        return Ok(());
    };
    let head = repo.head()?;
    if head.peel_to_commit()?.id() != reached {
        return Ok(());
    }
    if reached != original {
        repo.reference_matching(head.name()?, original, true, reached, "undo: failed")?;
    }
    let mut index = repo.index()?;
    index.read(true)?;
    index.clear()?;
    for entry in staged {
        index.add(entry)?;
    }
    index.write()
}

#[cfg(test)]
mod probe;

/// Commits only `rel` (its file as it is now, or its removal) and nothing else of the open
/// changes, also nothing staged outside the app, which stays staged (#1593). `false` when that
/// changes nothing in the tree.
fn commit_path(
    repo: &Repository,
    rel: &Path,
    message: &str,
    fallback: Option<&Identity>,
) -> Result<bool, CommandError> {
    Ok(commit_only(repo, &[rel], message, fallback)?.is_some())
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
) -> Result<Operation, CommandError> {
    super::lock::locked(root, || discard_locked(root, path, fallback))
}

fn discard_locked(
    root: &Path,
    path: &str,
    fallback: Option<&Identity>,
) -> Result<Operation, CommandError> {
    let rel = Path::new(path);
    let plain = !path.is_empty()
        && rel
            .components()
            .all(|c| matches!(c, std::path::Component::Normal(_)))
        && rel.components().next().map(|c| c.as_os_str()) != Some(std::ffi::OsStr::new(".git"));
    if !plain {
        return Err(CommandError::coded(
            ErrorCode::InvalidName,
            format!("not a note of the vault: {path}"),
        ));
    }
    let backend = Git2Backend::open_vault(root)?;
    let repo = &backend.repo;
    let status = repo.status_file(rel).map_err(e)?;
    if kind_of(status).is_none() {
        return Err(CommandError::plain(format!(
            "{path} has no changes to discard"
        )));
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
            crate::write::write_in_root(root, &file, bytes).map_err(write_failed(&file))?;
            format!("discard changes: {path}")
        }
        None => {
            match std::fs::remove_file(&file) {
                Ok(()) => {}
                Err(err) if err.kind() == std::io::ErrorKind::NotFound => {}
                Err(err) => return Err(write_failed(&file)(err)),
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
    let message = operation_message(&summary, "discard");
    // Without a commit the newest operation would be an older one.
    if !commit_path(repo, rel, &message, fallback)? {
        return Err(CommandError::plain(format!(
            "{path} has no changes to discard"
        )));
    }
    last_operation(root)?.ok_or_else(|| CommandError::plain("the discard was not recorded"))
}

/// The bytes of a blob as the work tree holds them: with `core.autocrlf` (the default of Git
/// for Windows) a text blob with LF becomes CRLF, as a checkout writes it. A blob that is
/// binary or has a CR already stays as it is.
fn work_tree_bytes(repo: &Repository, blob: &[u8]) -> Vec<u8> {
    if !crate::review::autocrlf(repo) || blob.contains(&b'\r') || blob.contains(&0) {
        return blob.to_vec();
    }
    let mut out = Vec::with_capacity(blob.len() + blob.len() / 16);
    for &b in blob {
        if b == b'\n' {
            out.push(b'\r');
        }
        out.push(b);
    }
    out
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
) -> Result<Operation, CommandError> {
    super::lock::locked(root, || {
        restore_locked(root, path, from, revision, fallback)
    })
}

fn restore_locked(
    root: &Path,
    path: &str,
    from: &str,
    revision: &str,
    fallback: Option<&Identity>,
) -> Result<Operation, CommandError> {
    let plain = |p: &str| {
        let rel = Path::new(p);
        !p.is_empty()
            && rel
                .components()
                .all(|c| matches!(c, std::path::Component::Normal(_)))
            && rel.components().next().map(|c| c.as_os_str()) != Some(std::ffi::OsStr::new(".git"))
    };
    if !plain(path) || !plain(from) {
        return Err(CommandError::coded(
            ErrorCode::InvalidName,
            format!("not a note of the vault: {path}"),
        ));
    }
    let rel = Path::new(path);
    let backend = Git2Backend::open_vault(root)?;
    let repo = &backend.repo;
    let tree = repo
        .revparse_single(revision)
        .and_then(|o| o.peel_to_commit())
        .and_then(|c| c.tree())
        .map_err(e)?;
    let entry = tree.get_path(Path::new(from)).map_err(|_| {
        CommandError::coded(
            ErrorCode::NotFound,
            format!("{from} does not exist in {revision}"),
        )
    })?;
    let bytes = work_tree_bytes(repo, repo.find_blob(entry.id()).map_err(e)?.content());
    commit_path(repo, rel, "checkpoint before restore", fallback)?;
    let file = root.join(rel);
    crate::write::write_in_root(root, &file, &bytes).map_err(write_failed(&file))?;
    let short: String = revision.chars().take(7).collect();
    let message = operation_message(&format!("restore: {path} to {short}"), "restore");
    if !commit_path(repo, rel, &message, fallback)? {
        return Err(CommandError::plain("the note already has this version"));
    }
    last_operation(root)?.ok_or_else(|| CommandError::plain("the restore was not recorded"))
}

#[cfg(test)]
mod tests;
