//! The discard of the changes of a note (#319) and the restore of an older version (#324), each
//! as one operation commit.

use std::path::Path;

use git2::Repository;

use super::{last_operation, operation_message, Operation};
use crate::command_error::{CommandError, ErrorCode};
use crate::git::commit::commit_only;
use crate::git::status::kind_of;
use crate::git::{e, lfs, write_failed, Git2Backend, Identity};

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
/// its own. An LFS file is refused (`lfs-file`).
pub fn discard_note(
    root: &Path,
    path: &str,
    fallback: Option<&Identity>,
) -> Result<Operation, CommandError> {
    crate::git::lock::locked(root, || discard_locked(root, path, fallback))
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
    lfs::ensure_not_lfs(repo, path)?;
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
/// path of the note in `revision` (it differs after a rename). Other open changes stay open. An
/// LFS file is refused (`lfs-file`).
pub fn restore_note(
    root: &Path,
    path: &str,
    from: &str,
    revision: &str,
    fallback: Option<&Identity>,
) -> Result<Operation, CommandError> {
    crate::git::lock::locked(root, || {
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
    lfs::ensure_not_lfs(repo, path)?;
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
