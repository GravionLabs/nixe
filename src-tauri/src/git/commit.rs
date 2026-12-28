//! Commits of the vault: all changes or chosen notes, and the author.

use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use git2::{Index, IndexAddOption, Repository, Signature};

use super::{e, lfs, Git2Backend, Identity};
use crate::command_error::{CommandError, ErrorCode};

/// `YYYY-MM-DD HH:MM:SS` in UTC.
pub fn format_timestamp(secs: i64) -> String {
    let days = secs.div_euclid(86_400);
    let rem = secs.rem_euclid(86_400);
    // Civil date from days since 1970-01-01 (Howard Hinnant's algorithm).
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1_460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let day = doy - (153 * mp + 2) / 5 + 1;
    let month = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = yoe + era * 400 + i64::from(month <= 2);
    format!(
        "{year:04}-{month:02}-{day:02} {:02}:{:02}:{:02}",
        rem / 3_600,
        rem % 3_600 / 60,
        rem % 60
    )
}

pub fn default_message() -> String {
    let secs = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0);
    format!("vault backup: {}", format_timestamp(secs))
}

/// The error `no-author`.
pub(crate) fn no_author() -> CommandError {
    CommandError::coded(
        ErrorCode::NoAuthor,
        "no author: set user.name and user.email in the Git config or in the settings",
    )
}

/// The author of a commit in `repo`: `user.name` and `user.email` of its Git config, else
/// `fallback` (the identity of the settings, or a fixed one such as that of `nixe mcp`).
pub(crate) fn signature(
    repo: &Repository,
    fallback: Option<&Identity>,
) -> Result<Signature<'static>, CommandError> {
    match repo.signature() {
        Ok(sig) => Ok(sig),
        Err(_) => {
            let id = fallback
                .filter(|i| !i.name.trim().is_empty() && !i.email.trim().is_empty())
                .ok_or_else(no_author)?;
            Signature::now(id.name.trim(), id.email.trim()).map_err(e)
        }
    }
}

/// Whether libgit2 names a repository inside the vault (a clone, a linked worktree) that the
/// vault does not record: such a folder, and only it, is listed with a trailing `/`. A recorded
/// submodule has none.
pub(super) fn is_nested_repository(path: &[u8]) -> bool {
    path.ends_with(b"/")
}

/// `git add *` without the repositories inside the vault (#1828), which libgit2 refuses to add,
/// and without the raw content of LFS files (#1854). Deletions are not staged.
pub(super) fn add_all_files(repo: &Repository, index: &mut Index) -> Result<(), git2::Error> {
    let mut skip = |path: &Path, _: &[u8]| -> i32 {
        i32::from(
            is_nested_repository(path.as_os_str().as_encoded_bytes())
                || lfs::stores_raw(repo, path),
        )
    };
    index.add_all(["*"], IndexAddOption::DEFAULT, Some(&mut skip))
}

/// The names in each folder that was looked at.
type Listings = HashMap<PathBuf, HashSet<String>>;

/// The tracked path `rel` as the working folder spells it, when only upper and lower case differ:
/// the whole path, and how much of it reaches up to the first part that differs. `None` when
/// `rel` is spelled like that on disk, or is not there at all.
fn recased(workdir: &Path, rel: &str, listings: &mut Listings) -> Option<(String, usize)> {
    let mut folder = workdir.to_path_buf();
    let mut spelled = String::new();
    let mut differs = None;
    for part in rel.split('/') {
        let names = listings.entry(folder.clone()).or_insert_with(|| {
            std::fs::read_dir(&folder)
                .map(|entries| {
                    entries
                        .filter_map(|e| e.ok()?.file_name().into_string().ok())
                        .collect()
                })
                .unwrap_or_default()
        });
        let name = if names.contains(part) {
            part.to_owned()
        } else {
            let lower = part.to_lowercase();
            names.iter().find(|n| n.to_lowercase() == lower)?.to_owned()
        };
        folder.push(&name);
        if !spelled.is_empty() {
            spelled.push('/');
        }
        spelled.push_str(&name);
        if differs.is_none() && name != part {
            differs = Some(spelled.len());
        }
    }
    differs.map(|end| (spelled, end))
}

/// Gives the index entries of a case-only rename the spelling of the disk (#1843). With
/// `core.ignorecase`, the default of Git on macOS and Windows, libgit2 takes both spellings for
/// one path and sees no change. The entry is moved, not dropped, so a tracked file that `git add`
/// would refuse (ignored, a submodule) is not committed as deleted. An entry stays when the index
/// tracks the spelling of the disk too: two paths that differ in case only, as a case-sensitive
/// device can commit them, are no rename.
fn follow_recased(repo: &Repository, index: &mut Index) -> Result<(), git2::Error> {
    let ignore_case = repo.config()?.get_bool("core.ignorecase").unwrap_or(false);
    let Some(workdir) = repo.workdir().filter(|_| ignore_case) else {
        return Ok(());
    };
    let mut tracked: Vec<Vec<u8>> = index.iter().map(|entry| entry.path).collect();
    tracked.sort_unstable();
    let is_tracked = |path: &[u8]| {
        let folder = [path, b"/"].concat();
        let first = tracked.partition_point(|p| *p < folder);
        tracked.binary_search_by(|p| p.as_slice().cmp(path)).is_ok()
            || tracked.get(first).is_some_and(|p| p.starts_with(&folder))
    };
    let mut listings = Listings::new();
    let moved: Vec<(git2::IndexEntry, String)> = index
        .iter()
        .filter_map(|entry| {
            let rel = std::str::from_utf8(&entry.path).ok()?;
            let (spelled, end) = recased(workdir, rel, &mut listings)?;
            (!is_tracked(&spelled.as_bytes()[..end])).then_some((entry, spelled))
        })
        .collect();
    // All old ones first: libgit2 spells a new entry like the folders the index already has.
    for (entry, _) in &moved {
        let old = String::from_utf8_lossy(&entry.path);
        index.remove_path(Path::new(old.as_ref()))?;
    }
    for (mut entry, spelled) in moved {
        entry.path = spelled.into_bytes();
        index.add(&entry)?;
    }
    Ok(())
}

impl Git2Backend {
    /// Stages all changes and commits; returns the id of the commit. A change of an LFS file is
    /// left out (`lfs`).
    /// `message` defaults to `vault backup: <timestamp>`.
    pub fn commit(
        &self,
        message: Option<&str>,
        fallback: Option<&Identity>,
    ) -> Result<String, CommandError> {
        let repo = &self.repo;
        super::ensure_finished(repo)?;
        let mut index = repo.index().map_err(e)?;
        follow_recased(repo, &mut index).map_err(e)?;
        add_all_files(repo, &mut index).map_err(e)?;
        // `add_all` does not stage deletions.
        let mut skip_raw =
            |path: &Path, _: &[u8]| -> i32 { i32::from(lfs::stores_raw(repo, path)) };
        index.update_all(["*"], Some(&mut skip_raw)).map_err(e)?;
        lfs::unstage_raw(repo, &mut index).map_err(e)?;
        index.write().map_err(e)?;
        let tree = index.write_tree().map_err(e)?;
        let message = message
            .map(str::trim)
            .filter(|m| !m.is_empty())
            .map(str::to_owned)
            .unwrap_or_else(default_message);
        match commit_tree(repo, tree, &message, fallback)? {
            Some(oid) => Ok(oid.to_string()),
            None => Err(lfs::nothing_to_commit(&self.left_out()?)),
        }
    }

    /// The changed files that a commit leaves out because of Git LFS.
    pub(crate) fn left_out(&self) -> Result<Vec<String>, CommandError> {
        Ok(self
            .status()?
            .changes
            .into_iter()
            .filter(|c| c.lfs)
            .map(|c| c.path)
            .collect())
    }

    /// Commits only the given paths (vault-relative; a changed, new or deleted note); every other
    /// change stays in the working tree. Anything staged before is left out and stays staged.
    pub fn commit_paths(
        &self,
        paths: &[String],
        message: Option<&str>,
        fallback: Option<&Identity>,
    ) -> Result<String, CommandError> {
        let mut rels = Vec::with_capacity(paths.len());
        for path in paths {
            let rel = Path::new(path);
            if rel.is_absolute()
                || rel
                    .components()
                    .any(|c| matches!(c, std::path::Component::ParentDir))
            {
                return Err(CommandError::coded(
                    ErrorCode::OutsideVault,
                    format!("not a path of the vault: {path}"),
                ));
            }
            rels.push(rel);
        }
        let message = message
            .map(str::trim)
            .filter(|m| !m.is_empty())
            .map(str::to_owned)
            .unwrap_or_else(default_message);
        match commit_only(&self.repo, &rels, &message, fallback)? {
            Some(oid) => Ok(oid.to_string()),
            None => {
                let mut left_out = self.left_out()?;
                left_out.retain(|p| paths.contains(p));
                Err(lfs::nothing_to_commit(&left_out))
            }
        }
    }
}

/// Commits `paths` (relative to the working folder) as they are there now on top of HEAD, and
/// nothing else: what was staged before, e.g. with `git add` outside the app, neither goes into
/// the commit nor leaves the index (#1593). The tree is built in an in-memory index from HEAD;
/// the index of the repository changes only at `paths`. The raw content of an LFS file is left
/// out; a pointer of it that Git with LFS staged is committed. `None` when that changes no tree.
pub(super) fn commit_only(
    repo: &Repository,
    paths: &[&Path],
    message: &str,
    fallback: Option<&Identity>,
) -> Result<Option<git2::Oid>, CommandError> {
    super::ensure_finished(repo)?;
    let workdir = repo
        .workdir()
        .ok_or_else(|| CommandError::plain("the vault has no working folder"))?;
    let mut live = repo.index().map_err(e)?;
    let mut tree_index = git2::Index::new().map_err(e)?;
    if let Some(tree) = repo.head().ok().and_then(|h| h.peel_to_tree().ok()) {
        tree_index.read_tree(&tree).map_err(e)?;
    }
    for rel in paths {
        let raw = lfs::stores_raw(repo, rel);
        if raw && !lfs::is_staged_pointer(repo, &live, rel) {
            // Stays as HEAD has it (#1854).
            continue;
        }
        if workdir.join(rel).is_file() {
            // Through the index of the repository, so its filters and file mode apply. A staged
            // pointer is taken as it is: adding the file would replace it with the raw content.
            if !raw {
                live.add_path(rel).map_err(e)?;
            }
            let entry = live
                .get_path(rel, 0)
                .ok_or_else(|| CommandError::plain(format!("could not stage {}", rel.display())))?;
            tree_index.add(&entry).map_err(e)?;
        } else {
            // A path that is not in an index is already gone from it.
            let _ = live.remove_path(rel);
            let _ = tree_index.remove_path(rel);
        }
    }
    live.write().map_err(e)?;
    let tree = tree_index.write_tree_to(repo).map_err(e)?;
    commit_tree(repo, tree, message, fallback)
}

/// Writes `tree` as a commit on HEAD. `None` when it equals the tree of HEAD, or is empty
/// without a HEAD.
fn commit_tree(
    repo: &Repository,
    tree: git2::Oid,
    message: &str,
    fallback: Option<&Identity>,
) -> Result<Option<git2::Oid>, CommandError> {
    let tree = repo.find_tree(tree).map_err(e)?;
    let parent = repo.head().ok().and_then(|h| h.peel_to_commit().ok());
    let unchanged = match &parent {
        Some(p) => p.tree_id() == tree.id(),
        None => tree.is_empty(),
    };
    if unchanged {
        return Ok(None);
    }
    let sig = signature(repo, fallback)?;
    let parents: Vec<&git2::Commit> = parent.iter().collect();
    let oid = repo
        .commit(Some("HEAD"), &sig, &sig, message, &tree, &parents)
        .map_err(e)?;
    Ok(Some(oid))
}

pub fn vault_commit(
    root: &Path,
    message: Option<&str>,
    fallback: Option<&Identity>,
) -> Result<String, CommandError> {
    super::lock::locked(root, || {
        Git2Backend::open(root)
            .ok_or_else(super::not_a_repository)?
            .commit(message, fallback)
    })
}

/// Commits only the notes at `paths`; the other changes stay open (#326).
pub fn vault_commit_paths(
    root: &Path,
    paths: &[String],
    message: Option<&str>,
    fallback: Option<&Identity>,
) -> Result<String, CommandError> {
    super::lock::locked(root, || {
        Git2Backend::open(root)
            .ok_or_else(super::not_a_repository)?
            .commit_paths(paths, message, fallback)
    })
}

#[cfg(test)]
mod tests;
