//! Repairs what a sync killed in the middle (an iOS suspend, #1591) leaves behind: an unfinished
//! rebase and a detached HEAD. `sync_vault` runs both at its start, under the vault lock.
//!
//! Nothing local is dropped: the commits of the branch stay, and what was written or committed
//! on the detached HEAD after the interruption ends up on the branch.

use std::path::Path;

use git2::build::CheckoutBuilder;
use git2::{BranchType, Oid, Repository, RepositoryState, Status, StatusOptions};

use super::{move_branch, replay, Stamp};
use crate::command_error::{CommandError, ErrorCode};
use crate::git::{lfs, Identity};

/// What a sync repaired before it ran; `SyncReport::repaired`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum Repair {
    /// The rebase of an interrupted sync was cleaned up; the local commits stayed on the branch.
    InterruptedRebase,
    /// A detached HEAD was moved back to its branch, with its commits.
    DetachedHead,
}

/// The start of the error of a repair that cannot be done: `repair-failed: <reason>`.
pub const REPAIR_FAILED: &str = "repair-failed:";

/// The error `repair-failed` with its `reason`; the text is `repair-failed: <reason>`.
fn fail(reason: impl std::fmt::Display) -> CommandError {
    let reason = reason.to_string();
    CommandError::coded(ErrorCode::RepairFailed, format!("{REPAIR_FAILED} {reason}"))
        .with("reason", &reason)
}

fn git(e: git2::Error) -> CommandError {
    fail(e.message())
}

/// What the repair of an interrupted rebase did besides the cleanup.
#[derive(Debug, Default, PartialEq, Eq)]
pub struct RebaseRepair {
    /// Changes written during the interruption were committed.
    pub committed: bool,
    /// Notes that kept both versions while the changes of the interruption were brought onto
    /// the branch.
    pub conflicts: Vec<String>,
}

/// Ends a rebase that a sync left unfinished; `None` when there is none.
///
/// The rebase is aborted: the branch is checked out at its own commits again, the replayed
/// copies are dropped (the next pull replays them anew). What came after the rebase's last
/// commit (changes in the working tree, commits a sync made on the detached HEAD) is committed
/// and replayed onto the branch, a conflict keeping both versions as a pull does. A step the
/// rebase had applied but not committed is no change of the user and is dropped with it. A changed
/// LFS file is committed by neither: it waits in `.git` meanwhile and returns as it was, also
/// when the repair fails.
pub fn interrupted_rebase(
    dir: &Path,
    fallback: Option<&Identity>,
    stamp: &Stamp,
) -> Result<Option<RebaseRepair>, CommandError> {
    let repo = Repository::open(dir).map_err(git)?;
    // Left by a repair that was cut off.
    put_lfs_back(&repo, stamp)?;
    if !matches!(
        repo.state(),
        RepositoryState::Rebase
            | RepositoryState::RebaseInteractive
            | RepositoryState::RebaseMerge
            | RepositoryState::ApplyMailboxOrRebase
    ) {
        return Ok(None);
    }
    let mut rebase = repo.open_rebase(None).map_err(git)?;
    let head = repo
        .head()
        .and_then(|h| h.peel_to_commit())
        .map_err(git)?
        .id();
    let base = last_rebased(&repo, head)?;
    let (written, lfs_files) = commit_written_changes(&repo, head, fallback)?;
    let tip = written.unwrap_or(head);
    // No commit holds the LFS files, and the abort and the checkout would overwrite or remove
    // them.
    let repaired = set_lfs_aside(&repo, &lfs_files).and_then(|()| {
        rebase.abort().map_err(git)?;
        drop(rebase);
        // The reset of the abort keeps untracked files: the files of the rebase step and the new
        // files of the user, which the commit above already holds.
        repo.checkout_head(Some(CheckoutBuilder::new().force().remove_untracked(true)))
            .map_err(git)?;
        if tip == base {
            Ok(Vec::new())
        } else {
            replay_onto_head(&repo, base, tip, stamp).map_err(git)
        }
    });
    // On every way out, also after a failure.
    let put_back = put_lfs_back(&repo, stamp);
    let conflicts = repaired?;
    put_back?;
    Ok(Some(RebaseRepair {
        committed: written.is_some(),
        conflicts,
    }))
}

/// The last commit the rebase made (from its `rewritten` list), else its `onto`: the commits
/// after it on HEAD are not the rebase's.
fn last_rebased(repo: &Repository, head: Oid) -> Result<Oid, CommandError> {
    let state = repo.path().join("rebase-merge");
    let read_oid = |text: &str| Oid::from_str(text.trim()).ok();
    let rewritten = std::fs::read_to_string(state.join("rewritten"))
        .ok()
        .and_then(|text| {
            text.lines()
                .filter_map(|line| line.split_whitespace().nth(1))
                .next_back()
                .and_then(read_oid)
        })
        .filter(|&last| last == head || repo.graph_descendant_of(head, last).unwrap_or(false));
    if let Some(last) = rewritten {
        return Ok(last);
    }
    std::fs::read_to_string(state.join("onto"))
        .ok()
        .and_then(|text| read_oid(&text))
        .ok_or_else(|| fail("the interrupted rebase has no onto"))
}

/// Commits what the user changed in the working tree on top of `head` (without moving HEAD)
/// and returns that commit; `None` when nothing changed. The index of a rebase step holds the
/// step's result and the working tree matches it; only what differs from the index is the
/// user's. A conflicted path holds the markers of the step and is left out. Also returns the
/// user's changed LFS files, which the commit does not hold.
fn commit_written_changes(
    repo: &Repository,
    head: Oid,
    fallback: Option<&Identity>,
) -> Result<(Option<Oid>, Vec<String>), CommandError> {
    let workdir = repo
        .workdir()
        .ok_or_else(|| fail("the repository has no working directory"))?
        .to_path_buf();
    let mut opts = StatusOptions::new();
    opts.include_untracked(true)
        .recurse_untracked_dirs(true)
        .update_index(false);
    let written = Status::WT_NEW
        | Status::WT_MODIFIED
        | Status::WT_DELETED
        | Status::WT_RENAMED
        | Status::WT_TYPECHANGE;
    let (lfs_files, paths): (Vec<String>, Vec<String>) = repo
        .statuses(Some(&mut opts))
        .map_err(git)?
        .iter()
        .filter(|s| s.status().intersects(written) && !s.status().is_conflicted())
        // A path that is not UTF-8 fails the repair rather than being dropped from the commit.
        .map(|s| s.path().map(str::to_owned))
        .collect::<Result<Vec<_>, _>>()
        .map_err(git)?
        .into_iter()
        .partition(|p| lfs::stores_raw(repo, Path::new(p)));
    if paths.is_empty() {
        return Ok((None, lfs_files));
    }
    let parent = repo.find_commit(head).map_err(git)?;
    let mut index = repo.index().map_err(git)?;
    index.read_tree(&parent.tree().map_err(git)?).map_err(git)?;
    for path in &paths {
        let rel = Path::new(path);
        if workdir.join(rel).is_file() {
            index.add_path(rel).map_err(git)?;
        } else if index.get_path(rel, 0).is_some() {
            index.remove_path(rel).map_err(git)?;
        }
    }
    let tree_id = index.write_tree().map_err(git)?;
    // Only the tree was wanted: the index on disk stays the rebase's for the abort.
    index.read(true).map_err(git)?;
    if tree_id == parent.tree_id() {
        return Ok((None, lfs_files));
    }
    let tree = repo.find_tree(tree_id).map_err(git)?;
    let sig = crate::git::signature(repo, fallback)?;
    let message = crate::git::default_message();
    repo.commit(None, &sig, &sig, &message, &tree, &[&parent])
        .map(|id| (Some(id), lfs_files))
        .map_err(git)
}

/// The folder in `.git` that holds the changed LFS files while a rebase is aborted.
const LFS_ASIDE: &str = "nixe-lfs-aside";

/// Moves the changed LFS files out of the working tree into `.git` (#1854).
fn set_lfs_aside(repo: &Repository, paths: &[String]) -> Result<(), CommandError> {
    let Some(workdir) = repo.workdir() else {
        return Ok(());
    };
    for path in paths {
        move_file(&workdir.join(path), &repo.path().join(LFS_ASIDE).join(path))
            .map_err(|e| fail(format!("{path}: {e}")))?;
    }
    Ok(())
}

/// Moves every file that `set_lfs_aside` kept back to its place (`put_file_back`). One that
/// cannot be moved stays aside and does not hold up the others; the first such error is returned.
fn put_lfs_back(repo: &Repository, stamp: &Stamp) -> Result<(), CommandError> {
    let Some(workdir) = repo.workdir() else {
        return Ok(());
    };
    let aside = repo.path().join(LFS_ASIDE);
    let mut folders = vec![aside.clone()];
    let mut failed = None;
    while let Some(folder) = folders.pop() {
        let entries = match std::fs::read_dir(&folder) {
            Ok(entries) => entries,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => continue,
            Err(e) => return Err(fail(e)),
        };
        for entry in entries {
            let from = entry.map_err(fail)?.path();
            if from.is_dir() {
                folders.push(from);
            } else if let Ok(rel) = from.strip_prefix(&aside) {
                if let Err(e) = put_file_back(repo, workdir, &from, rel, stamp) {
                    failed.get_or_insert(e);
                }
            }
        }
    }
    if let Some(e) = failed {
        return Err(e);
    }
    // Only empty folders are left.
    let _ = std::fs::remove_dir_all(&aside);
    Ok(())
}

/// Moves the file `from` to `rel` in the working tree when nothing there gets lost: it is
/// missing, holds the same content or what a checkout of the repair wrote. Else the user wrote
/// it since, so both stay and the older one becomes a conflict copy beside it.
fn put_file_back(
    repo: &Repository,
    workdir: &Path,
    from: &Path,
    rel: &Path,
    stamp: &Stamp,
) -> Result<(), CommandError> {
    let failed = |e: std::io::Error| fail(format!("{}: {e}", rel.display()));
    let to = workdir.join(rel);
    let replaceable = match std::fs::symlink_metadata(&to) {
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => true,
        Err(e) => return Err(failed(e)),
        Ok(meta) => meta.is_file() && holds_known_content(repo, &to, from, rel),
    };
    if replaceable {
        return move_file(from, &to).map_err(failed);
    }
    let name = rel.file_name().unwrap_or_default().to_string_lossy();
    let mut device = stamp.device.clone();
    let mut n = 1;
    let copy = loop {
        let copy = rel.with_file_name(crate::conflict::copy_name(&name, &stamp.date, &device));
        if std::fs::symlink_metadata(workdir.join(&copy)).is_err() {
            break copy;
        }
        n += 1;
        device = format!("{} {n}", stamp.device);
    };
    // An attribute for this very path does not cover the copy: a commit would store it raw.
    if !lfs::is_lfs(repo, &copy) {
        return Err(fail(format!(
            "{} changed since the last sync; move its older version out of .git/{LFS_ASIDE}",
            rel.display()
        )));
    }
    move_file(from, &workdir.join(copy)).map_err(failed)
}

/// Whether the file `to` holds content that is also elsewhere: that of `from`, or that of HEAD
/// or of the branch an unfinished rebase started at, which a checkout of the repair writes.
fn holds_known_content(repo: &Repository, to: &Path, from: &Path, rel: &Path) -> bool {
    let hash = |file: &Path| Oid::hash_file(git2::ObjectType::Blob, file).ok();
    let Some(id) = hash(to) else {
        return false;
    };
    let head = repo.head().ok().and_then(|h| h.target());
    let start = std::fs::read_to_string(repo.path().join("rebase-merge").join("orig-head"))
        .ok()
        .and_then(|text| Oid::from_str(text.trim()).ok());
    hash(from) == Some(id)
        || [head, start].into_iter().flatten().any(|commit| {
            repo.find_commit(commit)
                .and_then(|c| c.tree())
                .and_then(|t| t.get_path(rel))
                .is_ok_and(|entry| entry.id() == id)
        })
}

/// A rename, or a copy and a removal when `.git` is on another file system.
fn move_file(from: &Path, to: &Path) -> std::io::Result<()> {
    if let Some(parent) = to.parent() {
        std::fs::create_dir_all(parent)?;
    }
    std::fs::rename(from, to).or_else(|_| {
        // A half-written copy must not pass for the file.
        std::fs::copy(from, to).inspect_err(|_| {
            let _ = std::fs::remove_file(to);
        })?;
        std::fs::remove_file(from)
    })
}

/// Replays the commits `base..tip` onto HEAD and moves HEAD's branch to the result (`replay`,
/// `move_branch`). A failure leaves HEAD detached at `tip`, so nothing is lost.
fn replay_onto_head(
    repo: &Repository,
    base: Oid,
    tip: Oid,
    stamp: &Stamp,
) -> Result<Vec<String>, git2::Error> {
    let onto = repo.reference_to_annotated_commit(&repo.head()?)?;
    let commits = repo.find_annotated_commit(tip)?;
    let upstream = repo.find_annotated_commit(base)?;
    let moved =
        replay(repo, &commits, &upstream, &onto, stamp).and_then(|(replayed, conflicts)| {
            move_branch(
                repo,
                onto.id(),
                replayed,
                "sync: repair an interrupted sync",
            )
            .map(|()| conflicts)
        });
    if moved.is_err() {
        let tip = repo.find_commit(tip)?;
        repo.checkout_tree(tip.as_object(), Some(CheckoutBuilder::new().safe()))?;
        repo.set_head_detached(tip.id())?;
    }
    moved
}

/// Moves a detached HEAD back to the local branch it continues (the branch whose tip it is or
/// descends from) and returns whether it was detached. Commit open changes first: they stay on
/// HEAD. A HEAD that continues no branch, or several equally, is not guessed at.
pub fn detached_head(dir: &Path) -> Result<bool, CommandError> {
    let repo = Repository::open(dir).map_err(git)?;
    if !repo.head_detached().map_err(git)? {
        return Ok(false);
    }
    let head = repo
        .head()
        .and_then(|h| h.peel_to_commit())
        .map_err(git)?
        .id();
    let mut continued: Vec<(String, Oid, bool)> = Vec::new();
    for branch in repo.branches(Some(BranchType::Local)).map_err(git)? {
        let (branch, _) = branch.map_err(git)?;
        let (Ok(name), Some(tip)) = (branch.get().name(), branch.get().target()) else {
            continue;
        };
        if tip == head || repo.graph_descendant_of(head, tip).map_err(git)? {
            continued.push((name.to_owned(), tip, branch.upstream().is_ok()));
        }
    }
    // The nearest: no other branch's tip lies between it and HEAD.
    let nearest: Vec<&(String, Oid, bool)> = continued
        .iter()
        .filter(|(_, tip, _)| {
            continued.iter().all(|(_, other, _)| {
                other == tip || !repo.graph_descendant_of(*other, *tip).unwrap_or(false)
            })
        })
        .collect();
    let chosen =
        match nearest.as_slice() {
            [one] => *one,
            [] => {
                return Err(fail(
                    "HEAD is detached and continues no branch; check out a branch with Git",
                ))
            }
            several => {
                let tracked: Vec<_> = several.iter().filter(|(_, _, up)| *up).collect();
                match tracked.as_slice() {
                    [one] => **one,
                    _ => return Err(fail(
                        "HEAD is detached and continues several branches; check out one with Git",
                    )),
                }
            }
        };
    let name = chosen.0.clone();
    repo.reference(
        &name,
        head,
        true,
        "sync: move the branch to the detached HEAD",
    )
    .map_err(git)?;
    repo.set_head(&name).map_err(git)?;
    Ok(true)
}
