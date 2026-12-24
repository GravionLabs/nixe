//! Files that `.gitattributes` gives `filter=lfs` (#1854). libgit2 runs no filters, so it would
//! store their raw content in place of the pointer of Git LFS. Every commit of Nixe leaves such
//! a change out instead; the user commits it with Git.

use std::collections::HashSet;
use std::io::Read;
use std::path::Path;

use git2::{AttrCheckFlags, Index, IndexEntry, IndexTime, Oid, Repository, Status};
use sha2::{Digest, Sha256};

use crate::command_error::{CommandError, ErrorCode};

/// The first line of a Git LFS pointer.
const POINTER_START: &[u8] = b"version https://git-lfs.github.com/spec/v1\n";
/// A pointer is smaller than this (the limit of the Git LFS specification).
const POINTER_LIMIT: u64 = 1024;

/// Whether the attributes give the vault-relative path `rel` the filter of Git LFS.
pub(crate) fn is_lfs(repo: &Repository, rel: &Path) -> bool {
    matches!(
        repo.get_attr(rel, "filter", AttrCheckFlags::default()),
        Ok(Some("lfs"))
    )
}

/// Whether adding the file at `rel` would store raw content of an LFS file: a regular file with
/// the filter that is not a pointer itself. A missing file (a deletion) and a link are not.
pub(crate) fn stores_raw(repo: &Repository, rel: &Path) -> bool {
    let Some(file) = repo.workdir().map(|w| w.join(rel)) else {
        return false;
    };
    let Ok(meta) = std::fs::symlink_metadata(&file) else {
        return false;
    };
    meta.is_file()
        && is_lfs(repo, rel)
        && !(meta.len() < POINTER_LIMIT
            && std::fs::read(&file).is_ok_and(|b| b.starts_with(POINTER_START)))
}

/// The content of the blob `id` when it is an LFS pointer.
fn pointer(repo: &Repository, id: Oid) -> Option<String> {
    let (size, _) = repo.odb().ok()?.read_header(id).ok()?;
    if size as u64 >= POINTER_LIMIT {
        return None;
    }
    let blob = repo.find_blob(id).ok()?;
    let content = blob.content();
    content
        .starts_with(POINTER_START)
        .then(|| String::from_utf8_lossy(content).into_owned())
}

/// Whether the blob `id` is the pointer of exactly the content of the file at `rel`: Git with
/// LFS then sees no change, though libgit2 does.
pub(crate) fn is_pointer_of(repo: &Repository, id: Oid, rel: &Path) -> bool {
    let (Some(text), Some(workdir)) = (pointer(repo, id), repo.workdir()) else {
        return false;
    };
    let field = |key: &str| text.lines().find_map(|l| l.strip_prefix(key));
    let (Some(hash), Some(size)) = (
        field("oid sha256:"),
        field("size ").and_then(|s| s.parse::<u64>().ok()),
    ) else {
        return false;
    };
    let file = workdir.join(rel);
    if !std::fs::metadata(&file).is_ok_and(|m| m.len() == size) {
        return false;
    }
    let Ok(mut file) = std::fs::File::open(file) else {
        return false;
    };
    let mut hasher = Sha256::new();
    let mut buffer = [0; 64 * 1024];
    loop {
        match file.read(&mut buffer) {
            Ok(0) => break,
            Ok(read) => hasher.update(&buffer[..read]),
            Err(_) => return false,
        }
    }
    let actual: String = hasher
        .finalize()
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect();
    actual == hash
}

/// Whether `index` holds the pointer of exactly the file at `rel`, as Git with LFS stages it.
pub(crate) fn is_staged_pointer(repo: &Repository, index: &Index, rel: &Path) -> bool {
    index
        .get_path(rel, 0)
        .is_some_and(|entry| is_pointer_of(repo, entry.id, rel))
}

/// The raw content of LFS files that the working tree holds as a change, also one that Git with
/// LFS would not call a change (`is_pointer_of`): what a checkout must not overwrite.
pub(crate) fn raw_changes(repo: &Repository) -> Result<Vec<String>, git2::Error> {
    let mut opts = git2::StatusOptions::new();
    opts.include_untracked(true)
        .recurse_untracked_dirs(true)
        .update_index(false);
    Ok(repo
        .statuses(Some(&mut opts))?
        .iter()
        .filter(|s| !s.status().intersects(Status::CONFLICTED))
        .filter_map(|s| s.path().ok().map(str::to_owned))
        .filter(|p| stores_raw(repo, Path::new(p)))
        .collect())
}

/// An index path to take back and its id and mode in HEAD; `None` when HEAD has no such file.
type Restore = (Vec<u8>, Option<(Oid, u32)>);

/// Takes raw content of LFS files out of `index`, e.g. what `git add` without Git LFS staged: the
/// entry gets the version of HEAD again, a new one is removed. A pointer stays, and so does a
/// blob HEAD holds already (a moved file), which adds nothing to the history.
pub(crate) fn unstage_raw(repo: &Repository, index: &mut Index) -> Result<(), git2::Error> {
    let head = repo.head().ok().and_then(|h| h.peel_to_tree().ok());
    let mut in_history = HashSet::new();
    if let Some(tree) = &head {
        tree.walk(git2::TreeWalkMode::PreOrder, |_, entry| {
            in_history.insert(entry.id());
            git2::TreeWalkResult::Ok
        })?;
    }
    let raw: Vec<Restore> = index
        .iter()
        .filter_map(|entry| {
            let rel = Path::new(std::str::from_utf8(&entry.path).ok()?);
            // A regular file (not a link or a submodule) whose blob is new.
            if entry.mode & 0o170_000 != 0o100_000
                || in_history.contains(&entry.id)
                || !is_lfs(repo, rel)
                || pointer(repo, entry.id).is_some()
            {
                return None;
            }
            let old = head
                .as_ref()
                .and_then(|t| t.get_path(rel).ok())
                .map(|e| (e.id(), e.filemode() as u32));
            Some((entry.path, old))
        })
        .collect();
    for (path, old) in raw {
        match old {
            Some((id, mode)) => index.add(&IndexEntry {
                ctime: IndexTime::new(0, 0),
                mtime: IndexTime::new(0, 0),
                dev: 0,
                ino: 0,
                mode,
                uid: 0,
                gid: 0,
                file_size: 0,
                id,
                flags: 0,
                flags_extended: 0,
                path,
            })?,
            None => index.remove_path(Path::new(String::from_utf8_lossy(&path).as_ref()))?,
        }
    }
    Ok(())
}

/// The error `nothing-to-save` of a commit whose only changes are the LFS files `left_out`.
pub(crate) fn nothing_to_commit(left_out: &[String]) -> CommandError {
    if left_out.is_empty() {
        return super::nothing_to_commit();
    }
    let files = left_out.join(", ");
    CommandError::coded(
        ErrorCode::NothingToSave,
        format!("nothing to commit: tracked by Git LFS, commit with Git: {files}"),
    )
    .with("lfs", &files)
}

/// The error `lfs-file` of a discard or restore of an LFS file: both would write and commit its
/// content without the filter.
pub(crate) fn ensure_not_lfs(repo: &Repository, path: &str) -> Result<(), CommandError> {
    if !is_lfs(repo, Path::new(path)) {
        return Ok(());
    }
    Err(CommandError::coded(
        ErrorCode::LfsFile,
        format!("{path} is tracked by Git LFS: discard or restore it with Git"),
    )
    .with("path", path))
}

#[cfg(test)]
mod tests;
