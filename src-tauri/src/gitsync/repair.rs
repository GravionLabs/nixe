//! Repairs what a sync killed in the middle (an iOS suspend, #1591) leaves behind: an unfinished
//! rebase and a detached HEAD. `sync_vault` runs both at its start, under the vault lock.
//!
//! Nothing local is dropped: the commits of the branch stay, and what was written or committed
//! on the detached HEAD after the interruption ends up on the branch.

use std::path::Path;

use git2::build::CheckoutBuilder;
use git2::{BranchType, Oid, RebaseOptions, Repository, RepositoryState, Status, StatusOptions};

use super::{keep_both, Stamp};
use crate::command_error::{CommandError, ErrorCode};
use crate::git::Identity;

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
/// rebase had applied but not committed is no change of the user and is dropped with it.
pub fn interrupted_rebase(
    dir: &Path,
    fallback: Option<&Identity>,
    stamp: &Stamp,
) -> Result<Option<RebaseRepair>, CommandError> {
    let repo = Repository::open(dir).map_err(git)?;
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
    let written = commit_written_changes(&repo, head, fallback)?;
    let tip = written.unwrap_or(head);
    rebase.abort().map_err(git)?;
    drop(rebase);
    // The reset of the abort keeps untracked files: the files of the rebase step and the new
    // files of the user, which the commit above already holds.
    repo.checkout_head(Some(CheckoutBuilder::new().force().remove_untracked(true)))
        .map_err(git)?;
    let conflicts = if tip == base {
        Vec::new()
    } else {
        replay_onto_head(&repo, base, tip, stamp).map_err(git)?
    };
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
/// user's. A conflicted path holds the markers of the step and is left out.
fn commit_written_changes(
    repo: &Repository,
    head: Oid,
    fallback: Option<&Identity>,
) -> Result<Option<Oid>, CommandError> {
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
    let paths: Vec<String> = repo
        .statuses(Some(&mut opts))
        .map_err(git)?
        .iter()
        .filter(|s| s.status().intersects(written) && !s.status().is_conflicted())
        // A path that is not UTF-8 fails the repair rather than being dropped from the commit.
        .map(|s| s.path().map(str::to_owned))
        .collect::<Result<_, _>>()
        .map_err(git)?;
    if paths.is_empty() {
        return Ok(None);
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
        return Ok(None);
    }
    let tree = repo.find_tree(tree_id).map_err(git)?;
    let sig = crate::git::signature(repo, fallback)?;
    let message = crate::git::default_message();
    repo.commit(None, &sig, &sig, &message, &tree, &[&parent])
        .map(Some)
        .map_err(git)
}

/// Replays the commits `base..tip` onto HEAD and moves HEAD's branch to the result. A conflict
/// keeps both versions (`keep_both`); a commit whose change the branch already has is skipped.
/// A failure aborts and leaves HEAD detached at `tip`, so nothing is lost.
fn replay_onto_head(
    repo: &Repository,
    base: Oid,
    tip: Oid,
    stamp: &Stamp,
) -> Result<Vec<String>, git2::Error> {
    let head = repo.head()?;
    let branch = match head.is_branch() {
        true => Some(head.name()?.to_owned()),
        false => None,
    };
    let onto = repo.reference_to_annotated_commit(&head)?;
    // From an id, not a ref: the rebase moves no branch, the branch is set below.
    let commits = repo.find_annotated_commit(tip)?;
    let upstream = repo.find_annotated_commit(base)?;
    let mut rebase = repo.rebase(
        Some(&commits),
        Some(&upstream),
        Some(&onto),
        Some(&mut RebaseOptions::new()),
    )?;
    let sig = repo
        .signature()
        .or_else(|_| git2::Signature::now("Nixe", "nixe@localhost"))?;
    let mut conflicts = Vec::new();
    let replay = (|| -> Result<(), git2::Error> {
        while let Some(op) = rebase.next() {
            op?;
            if repo.index()?.has_conflicts() {
                keep_both(repo, stamp, &mut conflicts)?;
            }
            match rebase.commit(None, &sig, None) {
                Err(e) if e.code() != git2::ErrorCode::Applied => return Err(e),
                _ => {}
            }
        }
        rebase.finish(None)
    })();
    if let Err(e) = replay {
        rebase.abort()?;
        return Err(e);
    }
    if let Some(name) = branch {
        let replayed = repo.head()?.peel_to_commit()?.id();
        repo.reference(&name, replayed, true, "sync: repair an interrupted sync")?;
        repo.set_head(&name)?;
    }
    Ok(conflicts)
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
