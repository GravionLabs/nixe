//! Git status and commit of the vault (#73). `GitBackend` is the seam the commands use;
//! `Git2Backend` implements it with libgit2 (no Git CLI needed, also on iOS).
//!
//! One file per topic (#748); every item that callers use is re-exported here, so the paths
//! `crate::git::…` do not depend on the file:
//! - `status`: the status of the working tree and the `.gitignore` entries of the vault
//! - `commit`: commits of all or some changes and the author
//! - `lfs`: the files of Git LFS, which no commit of Nixe stores (#1854)
//! - `operation`: structural operations of the vault, Undo, discard and restore of a note
//! - `history`: the history of a note, deleted and recent notes, the vault log
//! - `review`: branches that wait for review and their changes
//! - `size`: the size of `.git` and the largest attachments (#760)
//! - `lock`: the lock of a vault that every Git writer takes (#1588)
//!
//! Every error carries its code (`CommandError`, #1676): a libgit2 error by its class and code
//! (`e`), an own sentence by `CommandError::coded` or, without a code of its own,
//! `CommandError::plain`. No text of it is classified, so a path in it is never read as a code.

use std::path::Path;

use git2::{Repository, RepositoryState};
use serde::Serialize;

use crate::command_error::{CommandError, ErrorCode};

mod commit;
mod history;
mod init;
pub(crate) mod lfs;
pub mod lock;
mod operation;
mod review;
mod size;
mod status;

pub(crate) use commit::default_message;
pub(crate) use commit::signature;
pub use commit::{vault_commit, vault_commit_paths};
pub(crate) use history::notes_changed;
pub use history::{
    changes_between, deleted_notes, note_history, note_version, recent_notes, rev_at, vault_log,
    DeletedNote, HistoryEntry, RecentNote, VaultCommit,
};
pub use init::init_vault;
pub(crate) use operation::SCRIPT_INPUT_TRAILER;
pub use operation::{
    checkpoint, commit_operation, commit_operation_paths, discard_note, last_operation,
    restore_note, undo_operation, Operation,
};
#[cfg(all(test, unix))]
pub(crate) use review::review_base;
pub(crate) use review::review_range;
pub use review::{review_branches, review_changes, ReviewBranch, ReviewChanges};
pub use size::{repo_size, RepoSize};
pub use status::{
    gitignore_add, gitignore_dismiss, gitignore_ensure, gitignore_missing, vault_status,
};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum ChangeKind {
    Added,
    Modified,
    Deleted,
    /// Both sides of an unfinished merge, cherry-pick or revert changed it; only `status` sets it.
    Conflicted,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct GitChange {
    /// Path relative to the vault root.
    pub path: String,
    pub kind: ChangeKind,
    /// True for a new file Git does not track yet (not staged); only `status` sets it.
    pub untracked: bool,
    /// A file of Git LFS whose raw content a commit leaves out (`lfs`); only `status` sets it.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub lfs: bool,
    /// The other half of a rename or move: on the deleted note the new path, on the added note
    /// the old one. Only `status` sets it, for a note whose text did not change.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub pair: Option<String>,
}

impl GitChange {
    /// A change between two commits: it has nothing of the working tree.
    fn committed(path: &str, kind: ChangeKind) -> Self {
        Self {
            path: path.to_owned(),
            kind,
            untracked: false,
            lfs: false,
            pair: None,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct GitStatus {
    /// `None` on a detached HEAD.
    pub branch: Option<String>,
    pub changes: Vec<GitChange>,
    pub ahead: usize,
    pub behind: usize,
    /// Whether the repository has a remote to sync with.
    #[serde(rename = "hasRemote")]
    pub has_remote: bool,
}

/// Author used when the Git config has no `user.name` / `user.email`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Identity {
    pub name: String,
    pub email: String,
}

pub trait GitBackend {
    fn status(&self) -> Result<GitStatus, CommandError>;
    /// Stages all changes and commits; returns the id of the commit. A change of an LFS file is
    /// left out (`lfs`).
    /// `message` defaults to `vault backup: <timestamp>`.
    fn commit(
        &self,
        message: Option<&str>,
        fallback: Option<&Identity>,
    ) -> Result<String, CommandError>;
    /// Commits only the given paths (vault-relative; a changed, new or deleted note); every other
    /// change stays in the working tree. Anything staged before is left out and stays staged.
    fn commit_paths(
        &self,
        paths: &[String],
        message: Option<&str>,
        fallback: Option<&Identity>,
    ) -> Result<String, CommandError>;
}

pub struct Git2Backend {
    repo: Repository,
}

impl Git2Backend {
    /// `None` when the folder itself is not a Git repository (a repository further up
    /// does not count: the vault would show the changes of unrelated files).
    pub fn open(root: &Path) -> Option<Self> {
        Repository::open(root).ok().map(|repo| Self { repo })
    }

    /// `open`, or the error `not-a-repository`.
    pub(crate) fn open_vault(root: &Path) -> Result<Self, CommandError> {
        Self::open(root).ok_or_else(not_a_repository)
    }
}

/// The sentence of a vault that is no Git repository.
pub const NOT_A_REPOSITORY: &str = "the vault is not a Git repository";
/// The sentence of a commit that would change nothing.
pub const NOTHING_TO_COMMIT: &str = "nothing to commit";

/// The error `not-a-repository`.
pub(crate) fn not_a_repository() -> CommandError {
    CommandError::coded(ErrorCode::NotARepository, NOT_A_REPOSITORY)
}

/// The error `nothing-to-save`.
pub(crate) fn nothing_to_commit() -> CommandError {
    CommandError::coded(ErrorCode::NothingToSave, NOTHING_TO_COMMIT)
}

/// The sentence of a commit or sync that an unfinished merge, cherry-pick or revert refuses.
pub const UNFINISHED_MERGE: &str =
    "a merge, cherry-pick or revert is unfinished: finish or abort it in the terminal";

/// The error `unfinished-merge` while `repo` is in the middle of a merge, cherry-pick or revert.
/// A commit would end it as an ordinary commit, with the conflict markers in its notes, so every
/// writer that commits on the branch asks this first and changes nothing.
pub(crate) fn ensure_finished(repo: &Repository) -> Result<(), CommandError> {
    let unfinished = matches!(
        repo.state(),
        RepositoryState::Merge
            | RepositoryState::Revert
            | RepositoryState::RevertSequence
            | RepositoryState::CherryPick
            | RepositoryState::CherryPickSequence
    )
    // Between two steps of a sequence libgit2 reports a clean state.
    || repo.path().join("sequencer/todo").exists();
    if unfinished {
        return Err(CommandError::coded(
            ErrorCode::UnfinishedMerge,
            UNFINISHED_MERGE,
        ));
    }
    Ok(())
}

/// The result of the topic files: the error carries its code unless another one is named.
type Result<T, E = CommandError> = std::result::Result<T, E>;

/// A failed write at `path` with its code (`CommandError::io`).
fn write_failed(path: &Path) -> impl FnOnce(std::io::Error) -> CommandError + '_ {
    move |err| CommandError::io(path, &err, ErrorCode::WriteFailed)
}

/// A libgit2 error with its code (`CommandError::git`).
fn e(err: git2::Error) -> CommandError {
    CommandError::git(&err)
}

impl GitBackend for Git2Backend {
    fn status(&self) -> Result<GitStatus, CommandError> {
        self.read_status()
    }

    fn commit(
        &self,
        message: Option<&str>,
        fallback: Option<&Identity>,
    ) -> Result<String, CommandError> {
        self.commit_all(message, fallback)
    }

    fn commit_paths(
        &self,
        paths: &[String],
        message: Option<&str>,
        fallback: Option<&Identity>,
    ) -> Result<String, CommandError> {
        self.commit_selected(paths, message, fallback)
    }
}

/// What the tests of the topic files share.
#[cfg(test)]
pub(crate) mod test_support {
    use super::*;
    use crate::test_dir::TestDir;
    use std::fs;

    pub(super) fn temp(name: &str) -> TestDir {
        TestDir::new(&format!("nixe-git-{name}-"))
    }

    /// A repository with an identity in its own config and one commit of `a.md`.
    pub(super) fn repo_with_commit(name: &str) -> (TestDir, Git2Backend) {
        let dir = temp(name);
        let repo = Repository::init(&dir).unwrap();
        let mut cfg = repo.config().unwrap();
        cfg.set_str("user.name", "Config Author").unwrap();
        cfg.set_str("user.email", "config@example.com").unwrap();
        fs::write(dir.join("a.md"), "a").unwrap();
        let backend = Git2Backend { repo };
        backend.commit(Some("init"), None).unwrap();
        (dir, backend)
    }

    /// A repository of its own with one commit, in the folder `rel` of the vault.
    pub(crate) fn nested_repo(vault: &Path, rel: &str) -> git2::Repository {
        let path = vault.join(rel);
        fs::create_dir_all(&path).unwrap();
        let repo = git2::Repository::init(&path).unwrap();
        fs::write(path.join("inner.md"), "inner").unwrap();
        {
            let mut index = repo.index().unwrap();
            index.add_path(Path::new("inner.md")).unwrap();
            let tree = repo.find_tree(index.write_tree().unwrap()).unwrap();
            let sig = git2::Signature::now("T", "t@t").unwrap();
            repo.commit(Some("HEAD"), &sig, &sig, "inner", &tree, &[])
                .unwrap();
        }
        repo
    }

    pub(super) fn commit_file(
        dir: &Path,
        backend: &Git2Backend,
        name: &str,
        text: &str,
        msg: &str,
    ) {
        fs::write(dir.join(name), text).unwrap();
        backend.commit(Some(msg), None).unwrap();
    }
}
