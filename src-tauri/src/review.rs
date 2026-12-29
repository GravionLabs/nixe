//! Accept or reject the changes of a review branch per note and hunk, and merge the result (#109).
//!
//! The hunks of a note are the line differences between the review base ([`review_range`]: the merge
//! base, or the input commit of a script branch) and the branch tip. The
//! accepted ones (possibly edited) are applied to the base text; that text is then merged three
//! ways with the note as it is in the vault now. A note that does not merge cleanly is reported
//! with both versions and nothing is written until the user has decided on every one of them.

use std::fs;
use std::io::ErrorKind;
use std::path::Path;

use git2::{BranchType, DiffOptions, IndexEntry, Patch, Repository};
use serde::{Deserialize, Serialize};

use crate::git::{notes_changed, review_range, signature, ChangeKind, Identity};
use crate::gitprovider::Tokens;
use crate::gitsync;
use crate::write::resolve_in_root;

mod apply;
mod state;
use state::clear_state;
pub use state::{review_state_load, review_state_save};

fn e(err: git2::Error) -> String {
    err.message().to_owned()
}

/// One block of changed lines of a note. The indices are 0-based line numbers.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReviewHunk {
    pub index: usize,
    pub old_start: usize,
    pub old_lines: usize,
    pub new_start: usize,
    pub new_lines: usize,
    /// The lines of the review base this hunk replaces.
    pub old: String,
    /// The lines the branch has instead.
    pub new: String,
}

#[derive(Debug, Clone, Copy)]
struct Range {
    old_start: usize,
    old_lines: usize,
    new_start: usize,
    new_lines: usize,
}

/// How the user wants a note that does not merge cleanly to end.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Resolve {
    /// Keep the note as it is in the vault.
    Mine,
    /// Replace it with the accepted version of the branch.
    Branch,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HunkDecision {
    pub index: usize,
    pub accept: bool,
    /// The edited replacement for the hunk; `None` takes the lines of the branch.
    pub text: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NoteDecision {
    pub path: String,
    /// A note without hunks (an empty file) is accepted as a whole with this flag.
    #[serde(default)]
    pub accepted: bool,
    #[serde(default)]
    pub hunks: Vec<HunkDecision>,
    pub resolve: Option<Resolve>,
}

/// A note that cannot be merged without losing something: both versions.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct ReviewConflict {
    pub path: String,
    /// The note in the vault now; `None` when it is deleted there.
    pub mine: Option<String>,
    /// The accepted version of the branch; `None` when the branch deletes the note.
    pub branch: Option<String>,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReviewOutcome {
    /// The commit with the accepted changes; `None` when nothing was accepted, on conflicts, or
    /// when the accepted notes change nothing in the tree of HEAD.
    pub commit: Option<String>,
    /// Notes written or deleted.
    pub applied: Vec<String>,
    /// Those of `applied` that Git LFS tracks: written, but in no commit (#1854).
    pub left_out: Vec<String>,
    /// Not empty: nothing was written, resolve these first.
    pub conflicts: Vec<ReviewConflict>,
    /// The branch was deleted locally.
    pub branch_deleted: bool,
    /// The remote branch could not be deleted (the commit and the local deletion stand).
    pub warning: Option<String>,
}

fn blob_text(repo: &Repository, commit: git2::Oid, path: &str) -> Option<String> {
    let tree = repo.find_commit(commit).ok()?.tree().ok()?;
    let entry = tree.get_path(Path::new(path)).ok()?;
    let blob = repo.find_blob(entry.id()).ok()?;
    Some(String::from_utf8_lossy(blob.content()).into_owned())
}

fn ranges(old: &str, new: &str) -> Result<Vec<Range>, String> {
    let mut opts = DiffOptions::new();
    opts.context_lines(0);
    let patch = Patch::from_buffers(old.as_bytes(), None, new.as_bytes(), None, Some(&mut opts))
        .map_err(e)?;
    let mut out = Vec::new();
    for i in 0..patch.num_hunks() {
        let (h, _) = patch.hunk(i).map_err(e)?;
        // With no context an empty side names the line *before* the change.
        let start = |start: u32, lines: u32| {
            if lines == 0 {
                start as usize
            } else {
                start as usize - 1
            }
        };
        out.push(Range {
            old_start: start(h.old_start(), h.old_lines()),
            old_lines: h.old_lines() as usize,
            new_start: start(h.new_start(), h.new_lines()),
            new_lines: h.new_lines() as usize,
        });
    }
    Ok(out)
}

fn lines(text: &str) -> Vec<&str> {
    text.split_inclusive('\n').collect()
}

struct Resolved {
    base: git2::Oid,
    tip: git2::Oid,
    /// The arrived file of a script branch: it lies in the vault, not on the working branch.
    input: Option<String>,
}

fn resolve_rev(repo: &Repository, rev: &str) -> Result<Resolved, String> {
    let head = repo
        .head()
        .ok()
        .and_then(|h| h.target())
        .ok_or_else(|| "the vault has no commit yet".to_string())?;
    let tip = repo
        .revparse_single(rev)
        .and_then(|o| o.peel_to_commit())
        .map_err(e)?
        .id();
    let (base, input) = review_range(repo, head, tip).map_err(e)?;
    Ok(Resolved { base, tip, input })
}

/// The hunks of one note of the branch `tip` against its review base.
pub fn review_hunks(root: &Path, tip: &str, path: &str) -> Result<Vec<ReviewHunk>, String> {
    let repo = Repository::open(root).map_err(|_| "the vault is not a Git repository")?;
    let Resolved { base, tip, .. } = resolve_rev(&repo, tip)?;
    let old = blob_text(&repo, base, path).unwrap_or_default();
    let new = blob_text(&repo, tip, path).unwrap_or_default();
    let (ol, nl) = (lines(&old), lines(&new));
    Ok(ranges(&old, &new)?
        .into_iter()
        .enumerate()
        .map(|(index, r)| ReviewHunk {
            index,
            old_start: r.old_start,
            old_lines: r.old_lines,
            new_start: r.new_start,
            new_lines: r.new_lines,
            old: ol[r.old_start..r.old_start + r.old_lines].concat(),
            new: nl[r.new_start..r.new_start + r.new_lines].concat(),
        })
        .collect())
}

/// The base text with the accepted hunks applied; `(text, accepted, all)`.
fn compose(old: &str, new: &str, decision: &NoteDecision) -> Result<(String, bool, bool), String> {
    let (ol, nl) = (lines(old), lines(new));
    let rs = ranges(old, new)?;
    let mut out = String::new();
    let mut pos = 0;
    let (mut any, mut all) = (false, true);
    for (i, r) in rs.iter().enumerate() {
        out.push_str(&ol[pos..r.old_start].concat());
        let d = decision.hunks.iter().find(|d| d.index == i && d.accept);
        match d {
            Some(d) => {
                any = true;
                match &d.text {
                    Some(text) => {
                        out.push_str(text);
                        if !text.is_empty()
                            && !text.ends_with('\n')
                            && r.old_start + r.old_lines < ol.len()
                        {
                            out.push('\n');
                        }
                    }
                    None => out.push_str(&nl[r.new_start..r.new_start + r.new_lines].concat()),
                }
            }
            None => {
                all = false;
                out.push_str(&ol[r.old_start..r.old_start + r.old_lines].concat());
            }
        }
        pos = r.old_start + r.old_lines;
    }
    out.push_str(&ol[pos..].concat());
    if rs.is_empty() {
        (any, all) = (decision.accepted, decision.accepted);
    }
    Ok((out, any, all))
}

fn entry(repo: &Repository, path: &str, text: &str) -> Result<IndexEntry, String> {
    Ok(IndexEntry {
        ctime: git2::IndexTime::new(0, 0),
        mtime: git2::IndexTime::new(0, 0),
        dev: 0,
        ino: 0,
        mode: 0o100644,
        uid: 0,
        gid: 0,
        file_size: text.len() as u32,
        id: repo.blob(text.as_bytes()).map_err(e)?,
        flags: 0,
        flags_extended: 0,
        path: path.as_bytes().to_vec(),
    })
}

/// Three-way merge of `theirs` into `mine`; `None` when they overlap.
fn merge3(
    repo: &Repository,
    path: &str,
    base: Option<&str>,
    mine: &str,
    theirs: &str,
) -> Result<Option<String>, String> {
    let ancestor = base.map(|b| entry(repo, path, b)).transpose()?;
    let result = repo
        .merge_file_from_index(
            ancestor.as_ref().unwrap_or(&entry(repo, path, "")?),
            &entry(repo, path, mine)?,
            &entry(repo, path, theirs)?,
            None,
        )
        .map_err(e)?;
    if !result.is_automergeable() {
        return Ok(None);
    }
    Ok(Some(String::from_utf8_lossy(result.content()).into_owned()))
}

pub(crate) fn autocrlf(repo: &Repository) -> bool {
    repo.config()
        .and_then(|c| c.get_bool("core.autocrlf"))
        .unwrap_or(false)
}

/// What happens to one note: the text to write, or its deletion.
enum Action {
    Write(String),
    Delete,
}

/// Commits the accepted changes of the branch onto the working branch and, when asked, deletes the
/// branch. Without conflicts the vault changes in one step; with conflicts nothing changes.
/// Runs under the lock of the vault (#1658): a busy vault gives the `vault-busy` error.
pub fn review_finish(
    root: &Path,
    name: &str,
    tip: &str,
    decisions: &[NoteDecision],
    delete_branch: bool,
    fallback: Option<&Identity>,
    tokens: Tokens<'_>,
) -> Result<ReviewOutcome, String> {
    crate::git::lock::locked(root, || {
        finish_locked(root, name, tip, decisions, delete_branch, fallback, tokens)
    })
}

fn finish_locked(
    root: &Path,
    name: &str,
    tip: &str,
    decisions: &[NoteDecision],
    delete_branch: bool,
    fallback: Option<&Identity>,
    tokens: Tokens<'_>,
) -> Result<ReviewOutcome, String> {
    let repo = Repository::open(root).map_err(|_| "the vault is not a Git repository")?;
    crate::git::ensure_finished(&repo)?;
    let Resolved {
        base,
        tip: tip_id,
        input,
    } = resolve_rev(&repo, tip)?;
    let changes = notes_changed(&repo, &base.to_string(), &tip_id.to_string())?;
    let mut outcome = ReviewOutcome::default();
    let mut actions: Vec<(String, Action)> = Vec::new();

    for d in decisions {
        if d.resolve == Some(Resolve::Mine) {
            continue;
        }
        let Some(change) = changes.iter().find(|c| c.path == d.path) else {
            continue;
        };
        let old = blob_text(&repo, base, &d.path);
        let new = blob_text(&repo, tip_id, &d.path);
        let (text, any, all) = compose(
            old.as_deref().unwrap_or(""),
            new.as_deref().unwrap_or(""),
            d,
        )?;
        if !any {
            continue;
        }
        let target = if change.kind == ChangeKind::Deleted && all {
            None
        } else {
            Some(text)
        };
        // Before any note changes: a linked folder must not lead the review out of the vault.
        let abs = resolve_in_root(root, &root.join(&d.path))
            .map_err(|err| format!("{}: {err}", d.path))?;
        let read = fs::read_to_string(&abs);
        // Only a file that does not exist is gone; an unreadable one is still the user's.
        let gone = matches!(&read, Err(err) if err.kind() == ErrorKind::NotFound);
        let raw = read.ok();
        let mut mine = raw.clone();
        // With `core.autocrlf` (the default of Git for Windows) the vault has CRLF and the blobs
        // LF: compare and merge in LF, write as the note was.
        let crlf = autocrlf(&repo)
            && mine.as_deref().is_some_and(|m| m.contains("\r\n"))
            && !old.as_deref().is_some_and(|o| o.contains("\r\n"));
        if crlf {
            mine = mine.map(|m| m.replace("\r\n", "\n"));
        }
        let forced = d.resolve == Some(Resolve::Branch);
        let action = match (&target, &mine) {
            (None, None) => continue,
            (None, Some(m)) if forced || old.as_deref() == Some(m.as_str()) => Action::Delete,
            (Some(t), Some(m)) if m == t => continue,
            (Some(t), _) if forced => Action::Write(t.clone()),
            // A new note, or the arrived file that left the vault meanwhile.
            (Some(t), None)
                if old.is_none() || (gone && input.as_deref() == Some(d.path.as_str())) =>
            {
                Action::Write(t.clone())
            }
            (Some(t), Some(m)) if old.as_deref() == Some(m.as_str()) => Action::Write(t.clone()),
            (Some(t), Some(m)) => match merge3(&repo, &d.path, old.as_deref(), m, t)? {
                Some(merged) => Action::Write(merged),
                None => {
                    outcome.conflicts.push(ReviewConflict {
                        path: d.path.clone(),
                        // The note as it is in the vault, with its own line endings.
                        mine: raw,
                        branch: target.clone(),
                    });
                    continue;
                }
            },
            _ => {
                outcome.conflicts.push(ReviewConflict {
                    path: d.path.clone(),
                    // A file that is not UTF-8 must not look deleted.
                    mine: fs::read(&abs)
                        .ok()
                        .map(|b| String::from_utf8_lossy(&b).into_owned()),
                    branch: target.clone(),
                });
                continue;
            }
        };
        let action = match action {
            Action::Write(text) if crlf => {
                Action::Write(text.replace("\r\n", "\n").replace('\n', "\r\n"))
            }
            other => other,
        };
        actions.push((d.path.clone(), action));
    }
    if !outcome.conflicts.is_empty() {
        return Ok(outcome);
    }

    if !actions.is_empty() {
        // Before any note is touched: a missing author changes nothing.
        let sig = signature(&repo, fallback)?;
        let message = format!(
            "review: accept changes from {name}\n\nAccepted {} of {} changed notes.",
            actions.len(),
            changes.len()
        );
        // All notes or none (#1593).
        let applied = apply::apply_and_commit(&repo, root, &actions, &sig, &message)?;
        if let Some((oid, mut index)) = applied.commit {
            // The commit stands; an index that is not saved only shows the notes as staged again.
            if let Err(err) = index.write() {
                outcome.warning = Some(format!("the Git index could not be updated: {}", e(err)));
            }
            outcome.commit = Some(oid.to_string());
        }
        outcome.left_out = applied.left_out;
        outcome.applied = actions.iter().map(|(path, _)| path.clone()).collect();
    }
    if delete_branch {
        delete_review_branch(&repo, name, tokens, &mut outcome)?;
    }
    clear_state(&repo, name);
    Ok(outcome)
}

fn delete_review_branch(
    repo: &Repository,
    name: &str,
    tokens: Tokens<'_>,
    outcome: &mut ReviewOutcome,
) -> Result<(), String> {
    if let Ok(mut local) = repo.find_branch(name, BranchType::Local) {
        local.delete().map_err(e)?;
        outcome.branch_deleted = true;
    }
    // Remote-tracking refs of the branch: `<remote>/<name>`.
    let mut remotes: Vec<String> = Vec::new();
    for item in repo.branches(Some(BranchType::Remote)).map_err(e)? {
        let (branch, _) = item.map_err(e)?;
        if let Some((remote, rest)) = branch.name().ok().and_then(|n| n.split_once('/')) {
            if rest == name {
                remotes.push(remote.to_owned());
            }
        }
    }
    for remote in remotes {
        match push_delete(repo, &remote, name, tokens) {
            Ok(()) => {
                if let Ok(mut tracking) =
                    repo.find_branch(&format!("{remote}/{name}"), BranchType::Remote)
                {
                    let _ = tracking.delete();
                }
                outcome.branch_deleted = true;
            }
            Err(err) => {
                outcome.warning = Some(format!("the branch stays on {remote}: {err}"));
            }
        }
    }
    Ok(())
}

fn push_delete(
    repo: &Repository,
    remote: &str,
    name: &str,
    tokens: Tokens<'_>,
) -> Result<(), String> {
    let url = repo
        .find_remote(remote)
        .map_err(e)?
        .url()
        .unwrap_or_default()
        .to_owned();
    gitsync::with_auth(&url, tokens, |auth| {
        gitsync::push_refspecs(
            repo,
            &mut repo.find_remote(remote)?,
            &[format!(":refs/heads/{name}")],
            auth,
        )
    })
    .map_err(String::from)
}

#[cfg(test)]
mod tests;
