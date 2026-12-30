//! The sync cycle (commit, pull --rebase, push) and the token handling of remote operations
//! with libgit2, because iOS has no Git CLI. The token lives in the Keychain, never on disk.

pub(crate) mod checkout;
#[cfg(test)]
mod probe;
pub mod proxy;
pub mod repair;
mod replay;

use std::cell::{Cell, RefCell};
use std::path::Path;

use crate::command_error::{CommandError, ErrorCode};
use crate::credentials;
use crate::gitprovider::{Hosts, Tokens};
use checkout::{commit_open_changes, move_branch};
use git2::{Cred, FetchOptions, PushOptions, RemoteCallbacks, Repository};
use replay::replay;

/// The token of one remote operation, the hosts it may go to and whether the server rejected it.
pub struct Auth {
    token: String,
    hosts: Hosts,
    rejected: Cell<bool>,
}

impl Auth {
    pub fn new(token: String, hosts: Hosts) -> Self {
        Self {
            token,
            hosts,
            rejected: Cell::new(false),
        }
    }

    pub fn rejected(&self) -> bool {
        self.rejected.get()
    }

    /// The token for a request to `url`; refused for a host that is not allowed.
    fn credential(&self, url: &str) -> Result<Cred, git2::Error> {
        if !self.hosts.is_allowed_https(url) {
            return Err(git2::Error::from_str(
                "refusing to send credentials to a host that is not configured",
            ));
        }
        // GitHub accepts a personal access token as the password of any user name.
        Cred::userpass_plaintext("x-access-token", &self.token)
    }
}

pub fn callbacks(auth: Option<&Auth>) -> RemoteCallbacks<'_> {
    let mut cb = RemoteCallbacks::new();
    if let Some(auth) = auth {
        let mut offered = false;
        cb.credentials(move |url, _, _| {
            let credential = auth.credential(url)?;
            // libgit2 asks again after a rejected credential: fail instead of looping.
            if offered {
                auth.rejected.set(true);
                return Err(git2::Error::from_str("authentication failed"));
            }
            offered = true;
            Ok(credential)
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

/// How often a pull starts over because a note was saved while it ran.
const PULL_ATTEMPTS: u32 = 5;

/// `git pull --rebase`: fetch the branch and replay local commits on top of it. Also returns the
/// paths (vault-relative) of the notes that conflicted. A remote without the branch (an empty
/// one) is not an error: nothing is pulled and the result is `Pulled::NoRemoteBranch`.
///
/// Notes may be saved while this runs; none of them is reset (#1589, #1830). The replay happens
/// in memory (`replay`), and only a safe checkout brings its result to the working tree
/// (`checkout::move_branch`): a change of a file the pull does not touch stays. One of a file it
/// does touch stops the checkout before it writes, so the change is committed and the pull starts
/// over, at most `PULL_ATTEMPTS` times. A change of an LFS file is never committed: when the pull
/// touches that file, it fails (`lfs-blocked`). A rebase commits the open changes first. A conflict never
/// stops the sync: the remote version stays in the file and the local version is written next to
/// it as `Name (conflict <date> <device>).ext`; both are part of the rebased commit. A local
/// commit whose change the remote already has is skipped, so no empty commit is made. A pull that
/// fails leaves the branch where it was.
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
    #[cfg(test)]
    probe::reached(probe::Point::Fetched);
    let upstream = repo.find_annotated_commit(tip)?;
    let mut blocked = String::new();
    for _ in 0..PULL_ATTEMPTS {
        // What the analysis is about: the branch only moves from here.
        let seen = repo.head()?.peel_to_commit()?.id();
        let (analysis, _) = repo.merge_analysis(&[&upstream])?;
        if analysis.is_up_to_date() {
            return Ok((Pulled::UpToDate, Vec::new()));
        }
        let moved = if analysis.is_fast_forward() {
            move_branch(&repo, seen, upstream.id(), "sync: fast-forward")
                .map(|()| (Pulled::FastForward, Vec::new()))
        } else {
            commit_saved(&repo, dir)?;
            let head = repo.reference_to_annotated_commit(&repo.head()?)?;
            let (replayed, conflicts) = replay(&repo, &head, &upstream, &upstream, stamp)?;
            move_branch(&repo, head.id(), replayed, "sync: rebase")
                .map(|()| (Pulled::Rebased, conflicts))
        };
        match moved {
            // A file the pull changes was saved since the last commit: commit it and start over.
            Err(e) if e.code() == git2::ErrorCode::Conflict => {
                e.message().clone_into(&mut blocked);
                commit_saved(&repo, dir)?;
                clear_lfs_files(&repo, upstream.id())?;
            }
            other => return other,
        }
    }
    Err(git2::Error::from_str(&format!(
        "notes kept changing while the sync pulled; they are all kept, sync again ({blocked})"
    )))
}

/// Commits the changes saved since the last commit.
fn commit_saved(repo: &Repository, dir: &Path) -> Result<(), git2::Error> {
    commit_open_changes(dir)?;
    // The commit wrote the index through another handle.
    repo.index()?.read(true)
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
    fo.proxy_options(proxy::options());
    remote
        .fetch(&[branch], Some(&mut fo), None)
        .map_err(|e| proxy::explain_remote(e, repo, &remote, remote.url().ok()))?;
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

/// The start of the error of a pull that would overwrite LFS files: `lfs-blocked:<files>`.
const LFS_BLOCKED: &str = "lfs-blocked:";

/// Makes way for the pull to `upstream` among the LFS files it changes whose raw content the
/// working tree holds (#1854). Committing them first, as for a note, is not possible. One that is
/// exactly what its committed pointer names has no change, though libgit2 sees one when the index
/// does not have its stat data (a copied vault): it gets the pointer text back, so the checkout
/// goes on. Any other one is an error, and then no file is written.
fn clear_lfs_files(repo: &Repository, upstream: git2::Oid) -> Result<(), git2::Error> {
    let local = crate::git::lfs::raw_changes(repo)?;
    if local.is_empty() {
        return Ok(());
    }
    let base = repo.merge_base(repo.head()?.peel_to_commit()?.id(), upstream)?;
    let diff = repo.diff_tree_to_tree(
        Some(&repo.find_commit(base)?.tree()?),
        Some(&repo.find_commit(upstream)?.tree()?),
        None,
    )?;
    let changed: std::collections::HashSet<&Path> = diff
        .deltas()
        .flat_map(|d| [d.old_file().path(), d.new_file().path()])
        .flatten()
        .collect();
    let head = repo.head()?.peel_to_tree()?;
    let mut blocked = Vec::new();
    let mut unchanged = Vec::new();
    for path in local {
        let rel = Path::new(&path);
        if !changed.contains(rel) {
            continue;
        }
        match head.get_path(rel) {
            Ok(entry) if crate::git::lfs::is_pointer_of(repo, entry.id(), rel) => {
                unchanged.push((path, entry.id()));
            }
            _ => blocked.push(path),
        }
    }
    if !blocked.is_empty() {
        return Err(git2::Error::from_str(&format!(
            "{LFS_BLOCKED}{}",
            blocked.join(", ")
        )));
    }
    let workdir = repo
        .workdir()
        .ok_or_else(|| git2::Error::from_str("the vault has no working folder"))?;
    for (path, id) in unchanged {
        std::fs::write(workdir.join(&path), repo.find_blob(id)?.content())
            .map_err(|e| git2::Error::from_str(&format!("could not write {path}: {e}")))?;
    }
    Ok(())
}

pub fn push(dir: &Path, auth: Option<&Auth>) -> Result<(), git2::Error> {
    let repo = Repository::open(dir)?;
    let branch = branch_name(&repo)?;
    let spec = format!("refs/heads/{branch}:refs/heads/{branch}");
    let mut remote = repo.find_remote("origin")?;
    push_refspecs(&repo, &mut remote, &[spec], auth)
}

/// The start of the error of a ref the server refused: `push-rejected:<ref>: <server message>`.
pub const PUSH_REJECTED: &str = "push-rejected:";

/// `Remote::push` that fails when the server refuses a ref (protected branch, file too large,
/// pre-receive hook, locked ref). libgit2 returns `Ok` then and reports the refusal only through
/// `push_update_reference`; it also leaves the remote-tracking ref of a refused ref as it was.
pub fn push_refspecs(
    repo: &Repository,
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
        po.proxy_options(proxy::options());
        remote.push(specs, Some(&mut po)).map_err(|e| {
            let url = remote.pushurl().ok().flatten().or(remote.url().ok());
            proxy::explain_remote(e, repo, remote, url)
        })?;
    }
    match refused.into_inner() {
        Some(message) => Err(git2::Error::from_str(&message)),
        None => Ok(()),
    }
}

/// Runs a remote operation with the token stored for the host of `url`.
///
/// An allowed url (`Hosts::is_allowed_https`) without a stored token gives `auth-required:<host>`
/// without touching the network; a token the server rejects gives `auth-failed:<host>`. The
/// frontend asks for a (new) token on both. The operation of any other url (a local path, a host
/// that is not allowed) runs without a token.
pub fn with_auth<T>(
    url: &str,
    tokens: Tokens<'_>,
    op: impl FnOnce(Option<&Auth>) -> Result<T, git2::Error>,
) -> Result<T, CommandError> {
    let host = match credentials::host_of(url) {
        Some(host) if tokens.hosts.is_allowed_https(url) => host,
        _ => return op(None).map_err(err),
    };
    // The error of the keychain is foreign text.
    let token = tokens
        .store
        .get(&host)
        .map_err(|e| CommandError::classify(&e))?;
    let Some(token) = token else {
        return Err(auth_error(
            ErrorCode::AuthRequired,
            credentials::AUTH_REQUIRED,
            &host,
        ));
    };
    let auth = Auth::new(token, tokens.hosts.clone());
    match op(Some(&auth)) {
        Ok(value) => Ok(value),
        Err(_) if auth.rejected() => {
            forget_rejected(tokens, &host);
            Err(auth_error(
                ErrorCode::AuthFailed,
                credentials::AUTH_FAILED,
                &host,
            ))
        }
        Err(e) => Err(err(e)),
    }
}

/// The server answered the stored token with 401 (libgit2 asked for credentials again). The
/// token is deleted, so the next operation asks for a sign-in instead of failing the same way
/// (#1492); on iOS the delete takes the item of every access group.
fn forget_rejected(tokens: Tokens<'_>, host: &str) {
    log::warn!("the server rejected the stored token of {host} (HTTP 401)");
    match tokens.store.delete(host) {
        Ok(()) => log::info!("rejected token of {host} deleted"),
        Err(e) => log::warn!("rejected token of {host} not deleted: {e}"),
    }
}

/// `auth-required` or `auth-failed` with the `host`; the text is `<kind>:<host>`.
fn auth_error(code: ErrorCode, kind: &str, host: &str) -> CommandError {
    CommandError::coded(code, credentials::auth_error(kind, host)).with("host", host)
}

fn origin_url(dir: &Path) -> Result<String, CommandError> {
    let repo = Repository::open(dir).map_err(err)?;
    let remote = repo.find_remote("origin").map_err(err)?;
    Ok(remote.url().unwrap_or_default().to_owned())
}

/// A libgit2 error with its code: a ref the server refused (`push_refspecs`) is
/// `push-rejected`, any other is coded by its class (`CommandError::git`).
pub fn err(e: git2::Error) -> CommandError {
    if let Some(files) = e.message().strip_prefix(LFS_BLOCKED) {
        return CommandError::coded(
            ErrorCode::LfsBlocked,
            format!("the server changed files of Git LFS that have local changes: {files}"),
        )
        .with("files", files);
    }
    match e.message().strip_prefix(PUSH_REJECTED) {
        Some(rest) if e.class() == git2::ErrorClass::None => {
            CommandError::push_rejected(e.message(), rest)
        }
        _ => CommandError::git(&e),
    }
}

/// The error `no-remote`.
fn no_remote() -> CommandError {
    CommandError::coded(
        ErrorCode::NoRemote,
        "the repository has no remote named origin",
    )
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
    /// Changed LFS files that no commit holds: the user commits them with Git (#1854).
    #[serde(rename = "leftOut")]
    pub left_out: Vec<String>,
    /// What an earlier, interrupted sync had left broken and this one repaired first.
    pub repaired: Vec<repair::Repair>,
}

/// Commits open changes, fetches, rebases local commits onto the remote branch and pushes.
/// Every step that fails leaves the repository clean (the pull changes nothing then). A rebase or a
/// detached HEAD that an interrupted sync left behind is repaired first (`repair`); during an
/// unfinished merge, cherry-pick or revert nothing is done (`unfinished-merge`). Runs under
/// the lock of the vault (#1588), checkout of a fast-forward included.
pub fn sync_vault(
    dir: &Path,
    fallback: Option<&crate::git::Identity>,
    tokens: Tokens<'_>,
) -> Result<SyncReport, CommandError> {
    crate::git::lock::locked(dir, || sync_locked(dir, fallback, tokens))
}

fn sync_locked(
    dir: &Path,
    fallback: Option<&crate::git::Identity>,
    tokens: Tokens<'_>,
) -> Result<SyncReport, CommandError> {
    use crate::git::Git2Backend;
    let Ok(repo) = Repository::open(dir) else {
        return Err(crate::git::not_a_repository());
    };
    // Before anything is repaired, committed or fetched.
    crate::git::ensure_finished(&repo)?;
    let stamp = Stamp::now();
    let mut report = SyncReport::default();
    if let Some(repaired) = repair::interrupted_rebase(dir, fallback, &stamp)? {
        report.repaired.push(repair::Repair::InterruptedRebase);
        report.committed = repaired.committed;
        report.conflicts = repaired.conflicts;
    }
    // Opened after the repair, which changed the repository through its own handle.
    let backend = Git2Backend::open_vault(dir)?;
    if backend.status()?.changes.iter().any(|c| !c.lfs) {
        match backend.commit(None, fallback) {
            Ok(_) => report.committed = true,
            // What is left is raw content that was staged outside the app.
            Err(e) if e.code == ErrorCode::NothingToSave => {}
            Err(e) => return Err(e),
        }
    }
    if repair::detached_head(dir)? {
        report.repaired.push(repair::Repair::DetachedHead);
    }
    let url = origin_url(dir).map_err(|_| no_remote())?;
    let head_before = git2::Repository::open(dir)
        .ok()
        .and_then(|r| r.head().ok().and_then(|h| h.target()))
        .map(|id| id.to_string());
    let (pulled, conflicts) = with_auth(&url, tokens, |auth| {
        pull_rebase_keeping_both(dir, auth, &stamp)
    })?;
    report.pulled = matches!(pulled, Pulled::FastForward | Pulled::Rebased);
    if report.pulled {
        report.pulled_from = head_before;
    }
    report.conflicts.extend(conflicts);
    // Decided from the branch on the remote, not from `ahead`: a new vault has no upstream yet.
    if pulled == Pulled::NoRemoteBranch || !remote_has_head(dir).map_err(err)? {
        with_auth(&url, tokens, |auth| push(dir, auth))?;
        report.pushed = true;
    }
    set_missing_upstream(dir).map_err(err)?;
    report.left_out = Git2Backend::open_vault(dir)?.left_out()?;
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

#[cfg(test)]
use git2::Signature;
#[cfg(test)]
mod test_support;
#[cfg(test)]
use test_support::pull_rebase;
#[cfg(test)]
pub use test_support::{clone, commit_all};

#[cfg(test)]
mod tests;
