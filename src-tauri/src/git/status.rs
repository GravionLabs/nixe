//! The status of the working tree and the `.gitignore` entries of the vault.

use std::path::Path;

use git2::{Status, StatusOptions};

use super::{e, write_failed, ChangeKind, Git2Backend, GitChange, GitStatus, Result};

pub(super) fn kind_of(s: Status) -> Option<ChangeKind> {
    if s.intersects(Status::WT_DELETED | Status::INDEX_DELETED) {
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
            .filter_map(|s| {
                let status = s.status();
                Some(GitChange {
                    path: s.path().ok()?.to_owned(),
                    kind: kind_of(status)?,
                    untracked: status.contains(Status::WT_NEW)
                        && !status.contains(Status::INDEX_NEW),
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
mod tests {
    use super::*;
    use crate::git::test_support::{repo_with_commit, temp};
    use crate::git::*;
    use crate::test_dir::TestDir;
    use std::fs;

    #[test]
    fn a_folder_without_repository_has_no_git() {
        let dir = temp("none");
        assert!(Git2Backend::open(&dir).is_none());
        assert_eq!(vault_status(&dir).unwrap(), None);
        assert!(vault_commit(&dir, None, None).is_err());
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn a_repository_further_up_does_not_count() {
        let dir = temp("nested");
        Repository::init(&dir).unwrap();
        let sub = dir.join("vault");
        fs::create_dir_all(&sub).unwrap();
        assert!(Git2Backend::open(&sub).is_none());
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn lists_added_modified_and_deleted_notes() {
        let (dir, backend) = repo_with_commit("status");
        fs::write(dir.join("b.md"), "new").unwrap();
        fs::write(dir.join("a.md"), "changed").unwrap();
        let status = backend.status().unwrap();
        assert_eq!(
            status.changes,
            vec![
                GitChange {
                    path: "a.md".into(),
                    kind: ChangeKind::Modified,
                    untracked: false,
                    pair: None
                },
                GitChange {
                    path: "b.md".into(),
                    kind: ChangeKind::Added,
                    untracked: true,
                    pair: None
                },
            ]
        );
        fs::remove_file(dir.join("a.md")).unwrap();
        let status = backend.status().unwrap();
        assert_eq!(
            status.changes[0],
            GitChange {
                path: "a.md".into(),
                kind: ChangeKind::Deleted,
                untracked: false,
                pair: None
            }
        );
        assert!(status.branch.is_some());
        assert_eq!((status.ahead, status.behind), (0, 0));
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn a_status_leaves_the_index_untouched() {
        let (dir, backend) = repo_with_commit("status-index");
        // The text of the commit with another time: the status reads the file to see that.
        let file = fs::File::options()
            .write(true)
            .open(dir.join("a.md"))
            .unwrap();
        file.set_modified(std::time::SystemTime::UNIX_EPOCH)
            .unwrap();
        let index = fs::read(dir.join(".git/index")).unwrap();
        assert!(backend.status().unwrap().changes.is_empty());
        assert_eq!(fs::read(dir.join(".git/index")).unwrap(), index);
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn a_new_repository_reports_its_unborn_branch() {
        let dir = temp("unborn");
        let backend = Git2Backend {
            repo: Repository::init(&dir).unwrap(),
        };
        fs::write(dir.join("a.md"), "a").unwrap();
        let status = backend.status().unwrap();
        assert!(status.branch.is_some());
        assert_eq!(status.changes.len(), 1);
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn gitignore_missing_lists_all_entries_without_a_gitignore() {
        let (dir, _b) = repo_with_commit("gi-none");
        assert_eq!(
            gitignore_missing(&dir).unwrap().unwrap(),
            vec![".nixe/local/", ".*.nixe-tmp", ".trash/"]
        );
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn gitignore_missing_counts_other_patterns_as_covered() {
        let (dir, _b) = repo_with_commit("gi-covered");
        fs::write(dir.join(".gitignore"), ".nixe/*\n*.nixe-tmp\n").unwrap();
        assert_eq!(gitignore_missing(&dir).unwrap().unwrap(), vec![".trash/"]);
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn gitignore_missing_is_none_without_a_repository() {
        let dir = temp("gi-norepo");
        assert_eq!(gitignore_missing(&dir).unwrap(), None);
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn gitignore_add_appends_only_the_missing_lines() {
        let (dir, _b) = repo_with_commit("gi-add");
        fs::write(dir.join(".gitignore"), "z.log\n.trash/\nbuild").unwrap();
        let added = gitignore_add(&dir).unwrap();
        assert_eq!(added, vec![".nixe/local/", ".*.nixe-tmp"]);
        assert_eq!(
            fs::read_to_string(dir.join(".gitignore")).unwrap(),
            "z.log\n.trash/\nbuild\n\n# Nixe\n.nixe/local/\n.*.nixe-tmp\n"
        );
        assert!(gitignore_missing(&dir).unwrap().unwrap().is_empty());
        assert!(gitignore_add(&dir).unwrap().is_empty());
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn the_added_entries_keep_the_reading_positions_in_git() {
        let (dir, b) = repo_with_commit("gi-reading");
        gitignore_add(&dir).unwrap();
        for path in [".nixe/epub/a.epub-0.json", ".nixe/pdf/a.pdf-0.json"] {
            assert!(!b.repo.is_path_ignored(path).unwrap(), "{path}");
        }
        assert!(b
            .repo
            .is_path_ignored(".nixe/pdf/.a.pdf-0.json.nixe-tmp")
            .unwrap());
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn gitignore_add_creates_the_file() {
        let (dir, _b) = repo_with_commit("gi-create");
        gitignore_add(&dir).unwrap();
        assert_eq!(
            fs::read_to_string(dir.join(".gitignore")).unwrap(),
            "# Nixe\n.nixe/local/\n.*.nixe-tmp\n.trash/\n"
        );
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn gitignore_ensure_appends_once_and_keeps_the_file() {
        let (dir, _b) = repo_with_commit("gitignore-ensure");
        fs::write(dir.join(".gitignore"), "z.log").unwrap();
        assert!(gitignore_ensure(&dir, "Links/.archive/").unwrap());
        assert_eq!(
            fs::read_to_string(dir.join(".gitignore")).unwrap(),
            "z.log\n\n# Nixe\nLinks/.archive/\n"
        );
        assert!(!gitignore_ensure(&dir, "Links/.archive/").unwrap());
        assert_eq!(
            fs::read_to_string(dir.join(".gitignore"))
                .unwrap()
                .matches("Links/.archive/")
                .count(),
            1
        );
    }

    #[test]
    fn gitignore_ensure_matches_names_with_pattern_characters_literally() {
        for folder in ["[old] Links", "#later", "!keep", "a*b?"] {
            // `*` and `?` are no file name characters on Windows.
            if cfg!(windows) && folder.contains(['*', '?']) {
                continue;
            }
            let dir = TestDir::new("nixe-gitignore-literal-");
            git2::Repository::init(&dir).unwrap();
            let archive = format!("{folder}/.archive/");
            assert!(gitignore_ensure(&dir, &archive).unwrap(), "{folder}");
            assert!(!gitignore_ensure(&dir, &archive).unwrap(), "{folder}");
        }
    }

    #[test]
    fn gitignore_ensure_works_without_a_repository() {
        let dir = temp("gitignore-ensure-plain");
        assert!(gitignore_ensure(&dir, "Links/.archive").unwrap());
        assert!(!gitignore_ensure(&dir, "Links/.archive/").unwrap());
        assert_eq!(
            fs::read_to_string(dir.join(".gitignore")).unwrap(),
            "# Nixe\nLinks/.archive/\n"
        );
    }

    #[test]
    fn gitignore_dismiss_hides_the_hint() {
        let (dir, _b) = repo_with_commit("gi-dismiss");
        gitignore_dismiss(&dir).unwrap();
        assert!(dir.join(".nixe/local").is_dir());
        assert!(gitignore_missing(&dir).unwrap().unwrap().is_empty());
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn status_tells_whether_a_remote_is_set() {
        let (dir, backend) = repo_with_commit("hasremote");
        assert!(!backend.status().unwrap().has_remote);
        backend.repo.remote("origin", "file:///nowhere").unwrap();
        assert!(backend.status().unwrap().has_remote);
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn counts_ahead_and_behind_of_the_upstream() {
        let (dir, backend) = repo_with_commit("aheadbehind");
        let origin = temp("aheadbehind-origin");
        Repository::init_bare(&origin).unwrap();
        let repo = &backend.repo;
        let branch = backend.status().unwrap().branch.unwrap();
        repo.remote("origin", origin.to_str().unwrap()).unwrap();
        let mut remote = repo.find_remote("origin").unwrap();
        let spec = format!("refs/heads/{branch}:refs/heads/{branch}");
        remote.push(&[spec], None).unwrap();
        remote.fetch(&[&branch], None, None).unwrap();
        repo.find_branch(&branch, git2::BranchType::Local)
            .unwrap()
            .set_upstream(Some(&format!("origin/{branch}")))
            .unwrap();
        assert_eq!(
            (
                backend.status().unwrap().ahead,
                backend.status().unwrap().behind
            ),
            (0, 0)
        );
        fs::write(dir.join("b.md"), "b").unwrap();
        backend.commit(Some("second"), None).unwrap();
        let status = backend.status().unwrap();
        assert_eq!((status.ahead, status.behind), (1, 0));

        // Publish the second commit, then reset the local branch behind it.
        let spec = format!("refs/heads/{branch}:refs/heads/{branch}");
        repo.find_remote("origin")
            .unwrap()
            .push(&[spec], None)
            .unwrap();
        repo.find_remote("origin")
            .unwrap()
            .fetch(&[&branch], None, None)
            .unwrap();
        assert_eq!(
            {
                let s = backend.status().unwrap();
                (s.ahead, s.behind)
            },
            (0, 0)
        );
        let head = repo.head().unwrap().peel_to_commit().unwrap();
        let first = head.parent(0).unwrap();
        repo.reset(first.as_object(), git2::ResetType::Hard, None)
            .unwrap();
        let status = backend.status().unwrap();
        assert_eq!((status.ahead, status.behind), (0, 1));
        let _ = fs::remove_dir_all(dir);
        let _ = fs::remove_dir_all(origin);
    }

    #[test]
    fn a_renamed_note_is_reported_as_a_pair() {
        let (dir, backend) = repo_with_commit("pairs");
        fs::create_dir(dir.join("sub")).unwrap();
        fs::rename(dir.join("a.md"), dir.join("sub/moved.md")).unwrap();
        fs::write(dir.join("other.md"), "different").unwrap();
        let changes = backend.status().unwrap().changes;
        let pair = |path: &str| {
            changes
                .iter()
                .find(|c| c.path == path)
                .unwrap()
                .pair
                .clone()
        };
        assert_eq!(pair("a.md").as_deref(), Some("sub/moved.md"));
        assert_eq!(pair("sub/moved.md").as_deref(), Some("a.md"));
        assert_eq!(pair("other.md"), None);
        let _ = fs::remove_dir_all(dir);
    }
}
