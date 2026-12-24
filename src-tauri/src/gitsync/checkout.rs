//! The checkout of a pull (fast-forward or rebased commits) and of an Undo: it never discards a change of the working tree that is not
//! committed yet (#1589).

use std::collections::HashSet;
use std::path::Path;

use git2::{build::CheckoutBuilder, Commit, DiffOptions, ErrorCode, Oid, Repository};

/// Moves the branch from `expected` to `target`: the working tree first, HEAD only after it.
/// `target` was made on `expected`: when HEAD is another commit by now, e.g. one made outside the
/// app, nothing is written (`ErrorCode::Conflict`). The checkout is
/// safe: a file changed since the last commit that HEAD and `target` share stays as it is; one
/// that differs between them stops the checkout before it writes anything
/// (`ErrorCode::Conflict`). A checkout that fails while writing, or a branch that then cannot
/// move, is undone, so the working tree goes back to the old commit. `reflog` is the message of
/// the branch's reflog.
pub(crate) fn move_branch(
    repo: &Repository,
    expected: Oid,
    target: Oid,
    reflog: &str,
) -> Result<(), git2::Error> {
    let head = repo.head()?;
    let old = head.peel_to_commit()?;
    if old.id() != expected {
        return Err(git2::Error::new(
            ErrorCode::Conflict,
            git2::ErrorClass::Reference,
            "a commit was made meanwhile",
        ));
    }
    let new = repo.find_commit(target)?;
    let name = head.name()?;
    let mut checkout = CheckoutBuilder::new();
    checkout.safe();
    if let Err(e) = repo.checkout_tree(new.as_object(), Some(&mut checkout)) {
        if e.code() != ErrorCode::Conflict {
            return Err(undone(repo, &old, &new, e));
        }
        return Err(e);
    }
    // Only from the commit the checkout started at: a commit made meanwhile stays.
    if let Err(e) = repo.reference_matching(name, target, true, old.id(), reflog) {
        return Err(undone(repo, &old, &new, e));
    }
    Ok(())
}

/// Undoes what the checkout wrote and returns `error`, with the failure of the undo if it has one.
fn undone(
    repo: &Repository,
    old: &Commit<'_>,
    new: &Commit<'_>,
    error: git2::Error,
) -> git2::Error {
    match undo_partial_checkout(repo, old, new) {
        Ok(()) => error,
        Err(undo) => git2::Error::from_str(&format!(
            "{}; undoing the checkout failed: {}",
            error.message(),
            undo.message()
        )),
    }
}

/// Puts back what a failed checkout from `old` to `new` already wrote: every path the two
/// commits differ in that already holds the version of `new` (or is gone where `new` deleted
/// it) gets the version of `old` again, in the working tree and in the index. A path that
/// holds anything else (the checkout did not reach it, or the user changed it) is left alone.
fn undo_partial_checkout(
    repo: &Repository,
    old: &Commit<'_>,
    new: &Commit<'_>,
) -> Result<(), git2::Error> {
    let (old_tree, new_tree) = (old.tree()?, new.tree()?);
    let changed: Vec<_> = repo
        .diff_tree_to_tree(Some(&old_tree), Some(&new_tree), None)?
        .deltas()
        .filter_map(|d| {
            d.new_file()
                .path()
                .or(d.old_file().path())
                .map(Path::to_path_buf)
        })
        .collect();
    if changed.is_empty() {
        return Ok(());
    }
    let mut opts = DiffOptions::new();
    opts.include_untracked(true)
        .recurse_untracked_dirs(true)
        .disable_pathspec_match(true)
        .update_index(false);
    for path in &changed {
        opts.pathspec(path)?;
    }
    let differs: HashSet<_> = repo
        .diff_tree_to_workdir(Some(&new_tree), Some(&mut opts))?
        .deltas()
        .filter_map(|d| {
            d.new_file()
                .path()
                .or(d.old_file().path())
                .map(Path::to_path_buf)
        })
        .collect();
    let written: Vec<_> = changed
        .into_iter()
        .filter(|p| !differs.contains(p))
        .collect();
    if written.is_empty() {
        return Ok(());
    }
    repo.reset_default(Some(old.as_object()), &written)?;
    let mut checkout = CheckoutBuilder::new();
    checkout
        .force()
        .remove_untracked(true)
        .disable_pathspec_match(true);
    for path in &written {
        checkout.path(path)?;
    }
    repo.checkout_tree(old.as_object(), Some(&mut checkout))
}

/// Commits every change of the working tree, like the commit at the start of a sync; no change
/// is no commit. The author is the one of the Git config, else Nixe, as for the commits of a
/// rebase.
pub(super) fn commit_open_changes(dir: &Path) -> Result<(), git2::Error> {
    use crate::command_error::ErrorCode as Code;
    use crate::git::{Git2Backend, GitBackend, Identity};
    let backend = Git2Backend::open(dir)
        .ok_or_else(|| git2::Error::from_str("the vault is not a Git repository"))?;
    let nixe = Identity {
        name: "Nixe".into(),
        email: "nixe@localhost".into(),
    };
    match backend.commit(None, Some(&nixe)) {
        Err(e) if e.code != Code::NothingToSave => Err(git2::Error::from_str(&e.detail)),
        _ => Ok(()),
    }
}
