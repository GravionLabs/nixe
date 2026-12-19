//! Git status and commit of the vault (#73). `GitBackend` is the seam the commands use;
//! `Git2Backend` implements it with libgit2 (no Git CLI needed, also on iOS).
//!
//! One file per topic (#748); every item that callers use is re-exported here, so the paths
//! `crate::git::…` do not depend on the file:
//! - `status`: the status of the working tree and the `.gitignore` entries of the vault
//! - `commit`: commits of all or some changes and the author
//! - `operation`: structural operations of the vault, Undo, discard and restore of a note
//! - `history`: the history of a note, deleted and recent notes, the vault log
//! - `review`: branches that wait for review and their changes
//! - `size`: the size of `.git` and the largest attachments (#760)
//! - `lock`: the lock of a vault that every Git writer takes (#1588)

use std::path::Path;

use git2::Repository;
use serde::Serialize;

mod commit;
mod history;
mod init;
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
#[cfg(test)]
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
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct GitChange {
    /// Path relative to the vault root.
    pub path: String,
    pub kind: ChangeKind,
    /// True for a new file Git does not track yet (not staged); only `status` sets it.
    pub untracked: bool,
    /// The other half of a rename or move: on the deleted note the new path, on the added note
    /// the old one. Only `status` sets it, for a note whose text did not change.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub pair: Option<String>,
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
    fn status(&self) -> Result<GitStatus, String>;
    /// Stages all changes and commits; returns the id of the commit.
    /// `message` defaults to `vault backup: <timestamp>`.
    fn commit(&self, message: Option<&str>, fallback: Option<&Identity>) -> Result<String, String>;
    /// Commits only the given paths (vault-relative; a changed, new or deleted note); every other
    /// change stays in the working tree. Anything staged before is left out and stays staged.
    fn commit_paths(
        &self,
        paths: &[String],
        message: Option<&str>,
        fallback: Option<&Identity>,
    ) -> Result<String, String>;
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
}

fn e(err: git2::Error) -> String {
    err.message().to_owned()
}

impl GitBackend for Git2Backend {
    fn status(&self) -> Result<GitStatus, String> {
        self.read_status()
    }

    fn commit(&self, message: Option<&str>, fallback: Option<&Identity>) -> Result<String, String> {
        self.commit_all(message, fallback)
    }

    fn commit_paths(
        &self,
        paths: &[String],
        message: Option<&str>,
        fallback: Option<&Identity>,
    ) -> Result<String, String> {
        self.commit_selected(paths, message, fallback)
    }
}

/// What the tests of the topic files share.
#[cfg(test)]
mod test_support {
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
