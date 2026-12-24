//! The status of the working tree and the `.gitignore` entries of the vault.

use std::path::Path;

use git2::{Status, StatusOptions};

use super::commit::is_nested_repository;
use super::{e, lfs, write_failed, ChangeKind, Git2Backend, GitChange, GitStatus, Result};

pub(super) fn kind_of(s: Status) -> Option<ChangeKind> {
    if s.contains(Status::CONFLICTED) {
        Some(ChangeKind::Conflicted)
    } else if s.intersects(Status::WT_DELETED | Status::INDEX_DELETED) {
        Some(ChangeKind::Deleted)
    } else if s.intersects(Status::WT_NEW | Status::INDEX_NEW) {
        Some(ChangeKind::Added)
    } else if s.intersects(
        Status::WT_MODIFIED
            | Status::INDEX_MODIFIED
            | Status::WT_RENAMED
            | Status::INDEX_RENAMED
            | Status::WT_TYPECHANGE
            | Status::INDEX_TYPECHANGE,
    ) {
        Some(ChangeKind::Modified)
    } else {
        None
    }
}

impl Git2Backend {
    /// The status of the working tree; `GitBackend::status` calls it.
    pub(super) fn read_status(&self) -> Result<GitStatus> {
        let repo = &self.repo;
        let head = repo.head().ok();
        let branch: Option<String> = match &head {
            Some(h) if h.is_branch() => h.shorthand().ok().map(str::to_owned),
            Some(_) => None,
            // An unborn branch has no HEAD reference to resolve yet.
            None => repo.find_reference("HEAD").ok().and_then(|r| {
                r.symbolic_target()
                    .ok()
                    .flatten()
                    .and_then(|t| t.strip_prefix("refs/heads/"))
                    .map(str::to_owned)
            }),
        };

        let mut opts = StatusOptions::new();
        opts.include_untracked(true)
            .recurse_untracked_dirs(true)
            .include_ignored(false)
            .update_index(false);
        let statuses = repo.statuses(Some(&mut opts)).map_err(e)?;
        let mut changes: Vec<GitChange> = statuses
            .iter()
            // A repository inside the vault is never committed, so it is no open change.
            .filter(|s| !is_nested_repository(s.path_bytes()))
            .filter_map(|s| {
                let status = s.status();
                let path = s.path().ok()?.to_owned();
                let kind = kind_of(status)?;
                let mut left_out =
                    kind != ChangeKind::Conflicted && lfs::stores_raw(repo, Path::new(&path));
                if left_out && self.is_staged_pointer(&path) {
                    // Git with LFS sees no change in the working tree, only what is staged.
                    let staged = status.intersects(Status::INDEX_NEW | Status::INDEX_MODIFIED);
                    if !staged {
                        return None;
                    }
                    left_out = false;
                }
                Some(GitChange {
                    path,
                    kind,
                    untracked: status.contains(Status::WT_NEW)
                        && !status.contains(Status::INDEX_NEW),
                    lfs: left_out,
                    pair: None,
                })
            })
            .collect();
        changes.sort_by(|a, b| a.path.cmp(&b.path));
        self.pair_renames(&mut changes);

        let (mut ahead, mut behind) = (0, 0);
        if let (Some(head), Some(name)) = (&head, &branch) {
            if let (Some(local), Ok(Some(upstream))) = (
                head.target(),
                repo.find_branch(name, git2::BranchType::Local)
                    .and_then(|b| b.upstream())
                    .map(|u| u.get().target()),
            ) {
                (ahead, behind) = repo.graph_ahead_behind(local, upstream).map_err(e)?;
            }
        }
        let has_remote = repo.remotes().map(|r| !r.is_empty()).unwrap_or(false);
        Ok(GitStatus {
            branch,
            changes,
            ahead,
            behind,
            has_remote,
        })
    }

    /// Whether the index holds the LFS pointer of exactly the file at `path`.
    fn is_staged_pointer(&self, path: &str) -> bool {
        let rel = Path::new(path);
        self.repo
            .index()
            .ok()
            .and_then(|i| i.get_path(rel, 0))
            .is_some_and(|entry| lfs::is_pointer_of(&self.repo, entry.id, rel))
    }

    /// Marks a deleted and an added note with the same text as the two halves of a rename.
    fn pair_renames(&self, changes: &mut [GitChange]) {
        let repo = &self.repo;
        let (Some(workdir), Some(tree)) = (
            repo.workdir(),
            repo.head().ok().and_then(|h| h.peel_to_tree().ok()),
        ) else {
            return;
        };
        let mut gone: Vec<(usize, git2::Oid)> = Vec::new();
        for (i, c) in changes.iter().enumerate() {
            if c.kind != ChangeKind::Deleted {
                continue;
            }
            if let Ok(entry) = tree.get_path(Path::new(&c.path)) {
                gone.push((i, entry.id()));
            }
        }
        if gone.is_empty() {
            return;
        }
        for i in 0..changes.len() {
            if changes[i].kind != ChangeKind::Added {
                continue;
            }
            let Ok(id) =
                git2::Oid::hash_file(git2::ObjectType::Blob, workdir.join(&changes[i].path))
            else {
                continue;
            };
            let Some(pos) = gone
                .iter()
                .position(|(j, old)| *old == id && changes[*j].pair.is_none())
            else {
                continue;
            };
            let (j, _) = gone.remove(pos);
            changes[i].pair = Some(changes[j].path.clone());
            changes[j].pair = Some(changes[i].path.clone());
        }
    }
}

/// `None` when the vault is not a Git repository: the UI then shows nothing of Git.
pub fn vault_status(root: &Path) -> Result<Option<GitStatus>> {
    Git2Backend::open(root).map(|b| b.read_status()).transpose()
}

/// The `.gitignore` entries the vault needs, each with a path that must be ignored (#443).
const GITIGNORE_ENTRIES: [(&str, &str); 3] = [
    (".nixe/local/", ".nixe/local/x"),
    (".*.nixe-tmp", ".x.md.nixe-tmp"),
    (".trash/", ".trash/x"),
];

/// The file in `.nixe/local/` that marks the hint as dismissed for this vault.
const GITIGNORE_DISMISSED: &str = ".nixe/local/gitignore-hint-dismissed";

/// The standard entries the vault's Git ignore rules do not cover; `None` when the vault is no
/// Git repository. Asks Git itself (like `git check-ignore`), so a pattern in any form counts.
/// Empty when the hint was dismissed.
pub fn gitignore_missing(root: &Path) -> Result<Option<Vec<String>>> {
    let Some(backend) = Git2Backend::open(root) else {
        return Ok(None);
    };
    if root.join(GITIGNORE_DISMISSED).is_file() {
        return Ok(Some(Vec::new()));
    }
    let mut missing = Vec::new();
    for (entry, probe) in GITIGNORE_ENTRIES {
        if !backend.repo.is_path_ignored(probe).map_err(e)? {
            missing.push(entry.to_string());
        }
    }
    Ok(Some(missing))
}

/// Appends the missing entries under a `# Nixe` comment to `.gitignore`; existing lines stay as
/// they are. Returns the entries that were added.
pub fn gitignore_add(root: &Path) -> Result<Vec<String>> {
    let missing = {
        let Some(backend) = Git2Backend::open(root) else {
            return Err(super::not_a_repository());
        };
        let mut missing = Vec::new();
        for (entry, probe) in GITIGNORE_ENTRIES {
            if !backend.repo.is_path_ignored(probe).map_err(e)? {
                missing.push(entry.to_string());
            }
        }
        missing
    };
    if missing.is_empty() {
        return Ok(missing);
    }
    append_gitignore(root, &missing)?;
    Ok(missing)
}

/// Appends `entries` under a `# Nixe` comment to the `.gitignore` of the vault; the lines that
/// are there stay as they are.
fn append_gitignore(root: &Path, entries: &[String]) -> Result<()> {
    use std::io::Write;
    let path = root.join(".gitignore");
    let existing = std::fs::read_to_string(&path).unwrap_or_default();
    let mut block = String::new();
    if !existing.is_empty() {
        if !existing.ends_with('\n') {
            block.push('\n');
        }
        block.push('\n');
    }
    block.push_str("# Nixe\n");
    for entry in entries {
        block.push_str(entry);
        block.push('\n');
    }
    // A link would append the lines to whatever file it names.
    if std::fs::symlink_metadata(&path).is_ok_and(|m| m.file_type().is_symlink()) {
        return Err(crate::command_error::CommandError::plain(
            ".gitignore is a link and is not changed",
        ));
    }
    std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(&path)
        .and_then(|mut f| f.write_all(block.as_bytes()))
        .map_err(write_failed(Path::new(".gitignore")))
}

/// The `.gitignore` pattern that matches the path `path` itself: the characters of a name that
/// a pattern would read as a wildcard, a comment or a negation are escaped.
fn literal_pattern(path: &str) -> String {
    let mut pattern = String::with_capacity(path.len());
    for (at, c) in path.chars().enumerate() {
        if matches!(c, '\\' | '*' | '?' | '[') || (at == 0 && matches!(c, '#' | '!')) {
            pattern.push('\\');
        }
        pattern.push(c);
    }
    pattern
}

/// Makes sure the vault-relative folder `dir` (with a trailing `/`, like `Links/.archive/`) is
/// ignored: appends it to `.gitignore` when Git does not ignore it yet (without a repository: when
/// no line of the file names it). Returns whether a line was added. Never rewrites the file.
pub fn gitignore_ensure(root: &Path, dir: &str) -> Result<bool> {
    let dir = format!("{}/", dir.trim_matches('/'));
    let pattern = literal_pattern(&dir);
    let covered = match Git2Backend::open(root) {
        Some(backend) => backend.repo.is_path_ignored(format!("{dir}x")).map_err(e)?,
        None => std::fs::read_to_string(root.join(".gitignore"))
            .unwrap_or_default()
            .lines()
            .map(|l| l.trim().trim_start_matches('/'))
            .any(|l| l == pattern || l == pattern.trim_end_matches('/')),
    };
    if covered {
        return Ok(false);
    }
    append_gitignore(root, &[pattern])?;
    Ok(true)
}

/// Hides the `.gitignore` hint for this vault; the choice lives in `.nixe/local/`.
pub fn gitignore_dismiss(root: &Path) -> Result<()> {
    let path = root.join(GITIGNORE_DISMISSED);
    crate::write::write_in_root(root, &path, b"").map_err(write_failed(&path))
}

#[cfg(test)]
mod tests;
