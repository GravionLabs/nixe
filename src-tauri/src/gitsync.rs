//! The sync cycle (commit, pull --rebase, push) and the token handling of remote operations
//! with libgit2, because iOS has no Git CLI. The token lives in the Keychain, never on disk.

use std::cell::{Cell, RefCell};
use std::path::Path;

use crate::credentials::{self, TokenStore};
use git2::{
    Cred, FetchOptions, PushOptions, RebaseOptions, RemoteCallbacks, Repository, Signature,
};

/// True for plain `https://<allowed host>/...` URLs (github.com or a configured GitHub
/// Enterprise host) without user info, whitespace or control characters. Only such URLs may
/// ever receive the token.
pub fn is_github_https(url: &str) -> bool {
    crate::gitprovider::is_allowed_https(url)
}

/// The token of one remote operation and whether the server rejected it.
pub struct Auth {
    token: String,
    rejected: Cell<bool>,
}

impl Auth {
    pub fn new(token: String) -> Self {
        Self {
            token,
            rejected: Cell::new(false),
        }
    }

    pub fn rejected(&self) -> bool {
        self.rejected.get()
    }
}

pub fn callbacks(auth: Option<&Auth>) -> RemoteCallbacks<'_> {
    let mut cb = RemoteCallbacks::new();
    if let Some(auth) = auth {
        let mut offered = false;
        // GitHub accepts a personal access token as the password of any user name.
        cb.credentials(move |url, _, _| {
            if !is_github_https(url) {
                return Err(git2::Error::from_str(
                    "refusing to send credentials to a host that is not configured",
                ));
            }
            // libgit2 asks again after a rejected credential: fail instead of looping.
            if offered {
                auth.rejected.set(true);
                return Err(git2::Error::from_str("authentication failed"));
            }
            offered = true;
            Cred::userpass_plaintext("x-access-token", &auth.token)
        });
    }
    cb
}

fn branch_name(repo: &Repository) -> Result<String, git2::Error> {
    let head = repo.head()?;
    head.shorthand().map(str::to_owned)
}

/// What `pull_rebase_keeping_both` did to the local branch.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Pulled {
    /// The remote has no branch of this name yet (a new, empty remote): nothing to pull.
    NoRemoteBranch,
    UpToDate,
    FastForward,
    Rebased,
}

/// Names that make a conflict copy: the date and the device of the local side.
#[derive(Debug, Clone)]
pub struct Stamp {
    pub date: String,
    pub device: String,
}

impl Stamp {
    pub fn now() -> Self {
        Self {
            date: crate::conflict::today(),
            device: crate::conflict::device_name(),
        }
    }
}

/// `git pull --rebase`: fetch the branch and replay local commits on top of it. Also returns the
/// paths (vault-relative) of the notes that conflicted. A remote without the branch (an empty
/// one) is not an error: nothing is pulled and the result is `Pulled::NoRemoteBranch`.
///
/// Commit first. A change saved after that commit survives a fast-forward: one the remote did
/// not touch stays uncommitted, one it did is committed and rebased (`fast_forward`). A
/// conflict never stops the sync: the remote
/// version stays in the file and the local version is written next to it as
/// `Name (conflict <date> <device>).ext`; both are part of the rebased commit. A rebase that
/// fails for another reason is aborted, so the branch and the working tree are left as they were.
pub fn pull_rebase_keeping_both(
    dir: &Path,
    auth: Option<&Auth>,
    stamp: &Stamp,
) -> Result<(Pulled, Vec<String>), git2::Error> {
    let repo = Repository::open(dir)?;
    let branch = branch_name(&repo)?;
    let Some(tip) = fetch_branch(&repo, &branch, auth)? else {
        return Ok((Pulled::NoRemoteBranch, Vec::new()));
    };
    let upstream = repo.find_annotated_commit(tip)?;
    let (analysis, _) = repo.merge_analysis(&[&upstream])?;
    if analysis.is_up_to_date() {
        return Ok((Pulled::UpToDate, Vec::new()));
    }
    if analysis.is_fast_forward() {
        match fast_forward(&repo, upstream.id()) {
            Ok(()) => return Ok((Pulled::FastForward, Vec::new())),
            // A note changed since the sync's commit that the remote changed too: commit it
            // and rebase, so both versions stay.
            Err(e) if e.code() == git2::ErrorCode::Conflict => {
                commit_open_changes(dir)?;
                // The commit wrote the index through another handle.
                repo.index()?.read(true)?;
            }
            Err(e) => return Err(e),
        }
    }
    let head = repo.reference_to_annotated_commit(&repo.head()?)?;
    let mut opts = RebaseOptions::new();
    let mut rebase = repo.rebase(Some(&head), Some(&upstream), None, Some(&mut opts))?;
    let sig = repo
        .signature()
        .or_else(|_| Signature::now("Nixe", "nixe@localhost"))?;
    let mut conflicts = Vec::new();
    let replay = (|| -> Result<(), git2::Error> {
        while let Some(op) = rebase.next() {
            op?;
            if repo.index()?.has_conflicts() {
                keep_both(&repo, stamp, &mut conflicts)?;
            }
            rebase.commit(None, &sig, None)?;
        }
        rebase.finish(None)
    })();
    if let Err(e) = replay {
        rebase.abort()?;
        return Err(e);
    }
    Ok((Pulled::Rebased, conflicts))
}

/// Moves the branch to `target`, a descendant of HEAD, as `git merge --ff-only` does: the
/// working tree first, HEAD only after it. The checkout is safe: a file changed since the last
/// commit and not changed by the remote stays as it is; one the remote changed too stops the
/// checkout before it writes anything (`ErrorCode::Conflict`). A checkout that fails while
/// writing is undone, so HEAD and the working tree stay at the old commit.
fn fast_forward(repo: &Repository, target: git2::Oid) -> Result<(), git2::Error> {
    let old = repo.head()?.peel_to_commit()?;
    let new = repo.find_commit(target)?;
    let mut checkout = git2::build::CheckoutBuilder::new();
    checkout.safe();
    if let Err(e) = repo.checkout_tree(new.as_object(), Some(&mut checkout)) {
        if e.code() != git2::ErrorCode::Conflict {
            undo_partial_checkout(repo, &old, &new).map_err(|undo| {
                git2::Error::from_str(&format!(
                    "{}; undoing the checkout failed: {}",
                    e.message(),
                    undo.message()
                ))
            })?;
        }
        return Err(e);
    }
    repo.head()?.set_target(target, "sync: fast-forward")?;
    Ok(())
}

/// Puts back what a failed checkout from `old` to `new` already wrote: every path the two
/// commits differ in that already holds the version of `new` (or is gone where `new` deleted
/// it) gets the version of `old` again, in the working tree and in the index. A path that
/// holds anything else (the checkout did not reach it, or the user changed it) is left alone.
fn undo_partial_checkout(
    repo: &Repository,
    old: &git2::Commit<'_>,
    new: &git2::Commit<'_>,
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
    let mut opts = git2::DiffOptions::new();
    opts.include_untracked(true)
        .recurse_untracked_dirs(true)
        .disable_pathspec_match(true);
    for path in &changed {
        opts.pathspec(path);
    }
    let differs: std::collections::HashSet<_> = repo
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
    let mut checkout = git2::build::CheckoutBuilder::new();
    checkout
        .force()
        .remove_untracked(true)
        .disable_pathspec_match(true);
    for path in &written {
        checkout.path(path);
    }
    repo.checkout_tree(old.as_object(), Some(&mut checkout))
}

/// Commits every change of the working tree, like the commit at the start of a sync. The
/// author is the one of the Git config, else Nixe, as for the commits of a rebase.
fn commit_open_changes(dir: &Path) -> Result<(), git2::Error> {
    use crate::git::{Git2Backend, GitBackend, Identity};
    let backend = Git2Backend::open(dir)
        .ok_or_else(|| git2::Error::from_str("the vault is not a Git repository"))?;
    let nixe = Identity {
        name: "Nixe".into(),
        email: "nixe@localhost".into(),
    };
    backend
        .commit(None, Some(&nixe))
        .map(drop)
        .map_err(|e| git2::Error::from_str(&e))
}

/// Fetches `branch` from `origin` and returns its commit there, `None` when the remote has no
/// such branch. Also points the remote-tracking ref `refs/remotes/origin/<branch>` at it.
/// (On a remote without the branch libgit2 leaves an empty FETCH_HEAD, so the tip is taken
/// from the refs the remote advertised.)
fn fetch_branch(
    repo: &Repository,
    branch: &str,
    auth: Option<&Auth>,
) -> Result<Option<git2::Oid>, git2::Error> {
    let mut remote = repo.find_remote("origin")?;
    let mut fo = FetchOptions::new();
    fo.remote_callbacks(callbacks(auth));
    remote.fetch(&[branch], Some(&mut fo), None)?;
    let wanted = format!("refs/heads/{branch}");
    let tip = remote
        .list()?
        .iter()
        .find(|head| head.name() == wanted)
        .map(|head| head.oid());
    if let Some(tip) = tip {
        repo.reference(&tracking_ref(branch), tip, true, "sync: fetch")?;
    }
    Ok(tip)
}

fn tracking_ref(branch: &str) -> String {
    format!("refs/remotes/origin/{branch}")
}

/// Resolves every conflict of the index of a running rebase: the remote side ("ours" while
/// rebasing) stays at the path, the local side ("theirs") becomes the copy. A side that
/// deleted the file is restored from the common ancestor as the copy, so the edit stays.
fn keep_both(
    repo: &Repository,
    stamp: &Stamp,
    conflicts: &mut Vec<String>,
) -> Result<(), git2::Error> {
    let workdir = repo
        .workdir()
        .ok_or_else(|| git2::Error::from_str("the repository has no working directory"))?
        .to_path_buf();
    let mut index = repo.index()?;
    let entries: Vec<_> = index.conflicts()?.collect::<Result<_, _>>()?;
    for c in entries {
        let path_bytes = [&c.our, &c.their, &c.ancestor]
            .into_iter()
            .flatten()
            .map(|e| e.path.clone())
            .next()
            .ok_or_else(|| git2::Error::from_str("a conflict without a path"))?;
        let rel = String::from_utf8(path_bytes)
            .map_err(|_| git2::Error::from_str("a conflicting path is not UTF-8"))?;
        // (text at the path, text of the copy)
        let (kept, copy) = match (&c.our, &c.their) {
            (Some(our), Some(their)) => (our.id, their.id),
            (Some(our), None) => (our.id, ancestor_or(&c, our.id)),
            (None, Some(their)) => (their.id, ancestor_or(&c, their.id)),
            (None, None) => {
                index.conflict_remove(Path::new(&rel))?;
                continue;
            }
        };
        let file_name = Path::new(&rel)
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or(&rel);
        let parent = Path::new(&rel).parent().unwrap_or_else(|| Path::new(""));
        let mut copy_rel = parent.join(crate::conflict::copy_name(
            file_name,
            &stamp.date,
            &stamp.device,
        ));
        let mut n = 1;
        while workdir.join(&copy_rel).exists() || index.get_path(&copy_rel, 0).is_some() {
            n += 1;
            copy_rel = parent.join(crate::conflict::copy_name(
                file_name,
                &stamp.date,
                &format!("{} {n}", stamp.device),
            ));
        }
        index.conflict_remove(Path::new(&rel))?;
        for (rel_path, id) in [(Path::new(&rel), kept), (copy_rel.as_path(), copy)] {
            let blob = repo.find_blob(id)?;
            let file = workdir.join(rel_path);
            if let Some(dir) = file.parent() {
                std::fs::create_dir_all(dir).map_err(|e| git2::Error::from_str(&e.to_string()))?;
            }
            std::fs::write(&file, blob.content())
                .map_err(|e| git2::Error::from_str(&e.to_string()))?;
            index.add_path(rel_path)?;
        }
        conflicts.push(rel);
    }
    index.write()
}

fn ancestor_or(c: &git2::IndexConflict, fallback: git2::Oid) -> git2::Oid {
    c.ancestor.as_ref().map_or(fallback, |a| a.id)
}

pub fn push(dir: &Path, auth: Option<&Auth>) -> Result<(), git2::Error> {
    let repo = Repository::open(dir)?;
    let branch = branch_name(&repo)?;
    let spec = format!("refs/heads/{branch}:refs/heads/{branch}");
    let mut remote = repo.find_remote("origin")?;
    push_refspecs(&mut remote, &[spec], auth)
}

/// The start of the error of a ref the server refused: `push-rejected:<ref>: <server message>`.
pub const PUSH_REJECTED: &str = "push-rejected:";

/// `Remote::push` that fails when the server refuses a ref (protected branch, file too large,
/// pre-receive hook, locked ref). libgit2 returns `Ok` then and reports the refusal only through
/// `push_update_reference`; it also leaves the remote-tracking ref of a refused ref as it was.
pub fn push_refspecs(
    remote: &mut git2::Remote<'_>,
    specs: &[String],
    auth: Option<&Auth>,
) -> Result<(), git2::Error> {
    let refused: RefCell<Option<String>> = RefCell::new(None);
    {
        let mut cb = callbacks(auth);
        cb.push_update_reference(|refname, status| {
            if let Some(message) = status {
                refused
                    .borrow_mut()
                    .get_or_insert_with(|| format!("{PUSH_REJECTED}{refname}: {message}"));
            }
            Ok(())
        });
        let mut po = PushOptions::new();
        po.remote_callbacks(cb);
        remote.push(specs, Some(&mut po))?;
    }
    match refused.into_inner() {
        Some(message) => Err(git2::Error::from_str(&message)),
        None => Ok(()),
    }
}

/// Runs a remote operation with the token stored for the host of `url`.
///
/// A GitHub url without a stored token gives `auth-required:<host>` without touching the
/// network; a token the server rejects gives `auth-failed:<host>`. The frontend asks for a
/// (new) token on both. Other urls (a local path) need no token.
pub fn with_auth<T>(
    url: &str,
    store: &dyn TokenStore,
    op: impl FnOnce(Option<&Auth>) -> Result<T, git2::Error>,
) -> Result<T, String> {
    let host = match credentials::host_of(url) {
        Some(host) if is_github_https(url) => host,
        _ => return op(None).map_err(err),
    };
    let Some(token) = store.get(&host)? else {
        return Err(credentials::auth_error(credentials::AUTH_REQUIRED, &host));
    };
    let auth = Auth::new(token);
    match op(Some(&auth)) {
        Ok(value) => Ok(value),
        Err(_) if auth.rejected() => Err(credentials::auth_error(credentials::AUTH_FAILED, &host)),
        Err(e) => Err(err(e)),
    }
}

fn origin_url(dir: &Path) -> Result<String, String> {
    let repo = Repository::open(dir).map_err(err)?;
    let remote = repo.find_remote("origin").map_err(err)?;
    Ok(remote.url().unwrap_or_default().to_owned())
}

fn err(e: git2::Error) -> String {
    e.message().to_owned()
}

/// What one `Sync` did.
#[derive(Debug, Clone, Default, PartialEq, Eq, serde::Serialize)]
pub struct SyncReport {
    /// Open changes were committed first.
    pub committed: bool,
    /// Commits of the remote were brought in.
    pub pulled: bool,
    /// Local commits were published.
    pub pushed: bool,
    /// HEAD before the pull when it brought changes: the start of "what changed since the sync".
    #[serde(rename = "pulledFrom")]
    pub pulled_from: Option<String>,
    /// Notes (vault-relative) that both sides changed; each kept both versions.
    pub conflicts: Vec<String>,
}

/// Commits open changes, fetches, rebases local commits onto the remote branch and pushes.
/// Every step that fails leaves the repository clean (a rebase is aborted). Runs under the lock
/// of the vault (#1588), checkout of a fast-forward included.
pub fn sync_vault(
    dir: &Path,
    fallback: Option<&crate::git::Identity>,
    store: &dyn TokenStore,
) -> Result<SyncReport, String> {
    crate::git::lock::locked(dir, || sync_locked(dir, fallback, store))
}

fn sync_locked(
    dir: &Path,
    fallback: Option<&crate::git::Identity>,
    store: &dyn TokenStore,
) -> Result<SyncReport, String> {
    use crate::git::{Git2Backend, GitBackend};
    let backend = Git2Backend::open(dir).ok_or("the vault is not a Git repository")?;
    let mut report = SyncReport::default();
    if !backend.status()?.changes.is_empty() {
        backend.commit(None, fallback)?;
        report.committed = true;
    }
    let url = origin_url(dir).map_err(|_| "the repository has no remote named origin")?;
    let stamp = Stamp::now();
    let head_before = git2::Repository::open(dir)
        .ok()
        .and_then(|r| r.head().ok().and_then(|h| h.target()))
        .map(|id| id.to_string());
    let (pulled, conflicts) = with_auth(&url, store, |auth| {
        pull_rebase_keeping_both(dir, auth, &stamp)
    })?;
    report.pulled = matches!(pulled, Pulled::FastForward | Pulled::Rebased);
    if report.pulled {
        report.pulled_from = head_before;
    }
    report.conflicts = conflicts;
    // Decided from the branch on the remote, not from `ahead`: a new vault has no upstream yet.
    if pulled == Pulled::NoRemoteBranch || !remote_has_head(dir).map_err(err)? {
        with_auth(&url, store, |auth| push(dir, auth))?;
        report.pushed = true;
    }
    set_missing_upstream(dir).map_err(err)?;
    Ok(report)
}

/// True when the branch on the remote (as just fetched) is the local HEAD.
fn remote_has_head(dir: &Path) -> Result<bool, git2::Error> {
    let repo = Repository::open(dir)?;
    let head = repo.head()?.target();
    let remote = repo.refname_to_id(&tracking_ref(&branch_name(&repo)?)).ok();
    Ok(head.is_some() && head == remote)
}

/// Makes `origin/<branch>` the upstream of the branch when it has none and the remote has the
/// branch, as `git push -u` does; `git::status` counts ahead and behind against it.
fn set_missing_upstream(dir: &Path) -> Result<(), git2::Error> {
    let repo = Repository::open(dir)?;
    let name = branch_name(&repo)?;
    let mut branch = repo.find_branch(&name, git2::BranchType::Local)?;
    if branch.upstream().is_ok() || repo.find_reference(&tracking_ref(&name)).is_err() {
        return Ok(());
    }
    branch.set_upstream(Some(&format!("origin/{name}")))
}

/// Clone, commit and pull as the tests of this crate need them; the app itself clones in
/// `gitclone` and commits through `git::GitBackend`.
#[cfg(test)]
pub fn clone(url: &str, dest: &Path, auth: Option<&Auth>) -> Result<(), git2::Error> {
    let mut fo = FetchOptions::new();
    fo.remote_callbacks(callbacks(auth));
    git2::build::RepoBuilder::new()
        .fetch_options(fo)
        .clone(url, dest)?;
    Ok(())
}

/// Stages everything and commits. Returns false when nothing changed.
#[cfg(test)]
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

#[cfg(test)]
fn pull_rebase(dir: &Path, auth: Option<&Auth>) -> Result<Pulled, git2::Error> {
    pull_rebase_keeping_both(dir, auth, &Stamp::now()).map(|(pulled, _)| pulled)
}

#[cfg(test)]
mod tests;
