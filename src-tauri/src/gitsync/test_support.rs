//! Clone, commit and pull as the tests of this crate need them; the app itself clones in
//! `gitclone` and commits through `git::Git2Backend`.

use std::path::Path;

use git2::{FetchOptions, Repository, Signature};

use super::{callbacks, pull_rebase_keeping_both, Auth, Pulled, Stamp};

pub fn clone(url: &str, dest: &Path, auth: Option<&Auth>) -> Result<(), git2::Error> {
    let mut fo = FetchOptions::new();
    fo.remote_callbacks(callbacks(auth));
    git2::build::RepoBuilder::new()
        .fetch_options(fo)
        .clone(url, dest)?;
    Ok(())
}

/// Stages everything and commits. Returns false when nothing changed.
pub fn commit_all(dir: &Path, message: &str) -> Result<bool, git2::Error> {
    let repo = Repository::open(dir)?;
    let mut index = repo.index()?;
    index.add_all(["*"], git2::IndexAddOption::DEFAULT, None)?;
    index.write()?;
    let tree = repo.find_tree(index.write_tree()?)?;
    let parent = repo.head()?.peel_to_commit()?;
    if parent.tree_id() == tree.id() {
        return Ok(false);
    }
    let sig = repo
        .signature()
        .or_else(|_| Signature::now("Nixe", "nixe@localhost"))?;
    repo.commit(Some("HEAD"), &sig, &sig, message, &tree, &[&parent])?;
    Ok(true)
}

pub(super) fn pull_rebase(dir: &Path, auth: Option<&Auth>) -> Result<Pulled, git2::Error> {
    pull_rebase_keeping_both(dir, auth, &Stamp::now()).map(|(pulled, _)| pulled)
}
