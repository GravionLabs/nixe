//! Commits of the vault: all changes or chosen notes, and the author.

use std::path::Path;
use std::time::{SystemTime, UNIX_EPOCH};

use git2::{Index, IndexAddOption, Repository, Signature};

use super::{e, Git2Backend, GitBackend, Identity};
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

/// `git add *` without the repositories inside the vault (#1828), which libgit2 refuses to add.
/// Deletions are not staged.
pub(super) fn add_all_files(index: &mut Index) -> Result<(), git2::Error> {
    let mut skip_nested = |path: &Path, _: &[u8]| -> i32 {
        i32::from(is_nested_repository(path.as_os_str().as_encoded_bytes()))
    };
    index.add_all(["*"], IndexAddOption::DEFAULT, Some(&mut skip_nested))
}

impl Git2Backend {
    /// Stages all changes and commits; `GitBackend::commit` calls it.
    pub(super) fn commit_all(
        &self,
        message: Option<&str>,
        fallback: Option<&Identity>,
    ) -> Result<String, CommandError> {
        let repo = &self.repo;
        let mut index = repo.index().map_err(e)?;
        add_all_files(&mut index).map_err(e)?;
        // `add_all` does not stage deletions.
        index.update_all(["*"], None).map_err(e)?;
        index.write().map_err(e)?;
        let tree = index.write_tree().map_err(e)?;
        let message = message
            .map(str::trim)
            .filter(|m| !m.is_empty())
            .map(str::to_owned)
            .unwrap_or_else(default_message);
        commit_tree(repo, tree, &message, fallback)?
            .map(|oid| oid.to_string())
            .ok_or_else(super::nothing_to_commit)
    }

    /// Commits only the given paths; `GitBackend::commit_paths` calls it.
    pub(super) fn commit_selected(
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
        commit_only(&self.repo, &rels, &message, fallback)?
            .map(|oid| oid.to_string())
            .ok_or_else(super::nothing_to_commit)
    }
}

/// Commits `paths` (relative to the working folder) as they are there now on top of HEAD, and
/// nothing else: what was staged before, e.g. with `git add` outside the app, neither goes into
/// the commit nor leaves the index (#1593). The tree is built in an in-memory index from HEAD;
/// the index of the repository changes only at `paths`. `None` when that changes no tree.
pub(super) fn commit_only(
    repo: &Repository,
    paths: &[&Path],
    message: &str,
    fallback: Option<&Identity>,
) -> Result<Option<git2::Oid>, CommandError> {
    let workdir = repo
        .workdir()
        .ok_or_else(|| CommandError::plain("the vault has no working folder"))?;
    let mut live = repo.index().map_err(e)?;
    let mut tree_index = git2::Index::new().map_err(e)?;
    if let Some(tree) = repo.head().ok().and_then(|h| h.peel_to_tree().ok()) {
        tree_index.read_tree(&tree).map_err(e)?;
    }
    for rel in paths {
        if workdir.join(rel).is_file() {
            // Through the index of the repository, so its filters and file mode apply.
            live.add_path(rel).map_err(e)?;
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
mod tests {
    use super::*;
    use crate::git::test_support::{commit_file, nested_repo, repo_with_commit, temp};
    use crate::git::*;
    use std::fs;
    use std::path::Path;

    #[test]
    fn commit_stages_adds_changes_and_deletions() {
        let (dir, backend) = repo_with_commit("commit");
        fs::write(dir.join("b.md"), "new").unwrap();
        fs::remove_file(dir.join("a.md")).unwrap();
        backend.commit(Some("  my message  "), None).unwrap();
        assert!(backend.status().unwrap().changes.is_empty());
        let head = backend.repo.head().unwrap().peel_to_commit().unwrap();
        assert_eq!(head.message().ok(), Some("my message"));
        let tree = head.tree().unwrap();
        assert!(tree.get_name("b.md").is_some());
        assert!(tree.get_name("a.md").is_none());
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn a_partial_save_takes_only_the_chosen_notes() {
        let (dir, backend) = repo_with_commit("partial");
        commit_file(&dir, &backend, "mod.md", "old", "m");
        commit_file(&dir, &backend, "del.md", "gone", "d");
        commit_file(&dir, &backend, "old-name.md", "same text", "r");
        commit_file(&dir, &backend, "keep-mod.md", "k", "k");
        commit_file(&dir, &backend, "keep-del.md", "k", "k2");
        fs::write(dir.join("mod.md"), "changed").unwrap();
        fs::write(dir.join("new.md"), "fresh").unwrap();
        fs::remove_file(dir.join("del.md")).unwrap();
        fs::rename(dir.join("old-name.md"), dir.join("new-name.md")).unwrap();
        fs::write(dir.join("keep-mod.md"), "kept open").unwrap();
        fs::remove_file(dir.join("keep-del.md")).unwrap();
        fs::write(dir.join("keep-new.md"), "open").unwrap();

        let paths: Vec<String> = ["mod.md", "new.md", "del.md", "old-name.md", "new-name.md"]
            .map(String::from)
            .to_vec();
        backend.commit_paths(&paths, Some("part"), None).unwrap();

        let tree = backend.repo.head().unwrap().peel_to_tree().unwrap();
        let text = |name: &str| {
            let blob = tree
                .get_name(name)
                .unwrap()
                .to_object(&backend.repo)
                .unwrap();
            String::from_utf8(blob.as_blob().unwrap().content().to_vec()).unwrap()
        };
        assert_eq!(text("mod.md"), "changed");
        assert_eq!(text("new.md"), "fresh");
        assert!(tree.get_name("del.md").is_none());
        assert!(tree.get_name("old-name.md").is_none());
        assert_eq!(text("new-name.md"), "same text");
        // The others stay open.
        assert_eq!(text("keep-mod.md"), "k");
        assert!(tree.get_name("keep-del.md").is_some());
        assert!(tree.get_name("keep-new.md").is_none());
        let open: Vec<(String, ChangeKind)> = backend
            .status()
            .unwrap()
            .changes
            .into_iter()
            .map(|c| (c.path, c.kind))
            .collect();
        assert_eq!(
            open,
            vec![
                ("keep-del.md".to_string(), ChangeKind::Deleted),
                ("keep-mod.md".to_string(), ChangeKind::Modified),
                ("keep-new.md".to_string(), ChangeKind::Added),
            ]
        );
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn a_partial_save_leaves_out_what_was_staged_before() {
        let (dir, backend) = repo_with_commit("partial-staged");
        fs::write(dir.join("staged.md"), "s").unwrap();
        let mut index = backend.repo.index().unwrap();
        index.add_path(Path::new("staged.md")).unwrap();
        index.write().unwrap();
        fs::write(dir.join("b.md"), "b").unwrap();
        backend
            .commit_paths(&["b.md".to_string()], None, None)
            .unwrap();
        let tree = backend.repo.head().unwrap().peel_to_tree().unwrap();
        assert!(tree.get_name("b.md").is_some());
        assert!(tree.get_name("staged.md").is_none());
        // It stays staged (#1593).
        let status = backend.repo.status_file(Path::new("staged.md")).unwrap();
        assert_eq!(status, git2::Status::INDEX_NEW);
        let status = backend.repo.status_file(Path::new("b.md")).unwrap();
        assert_eq!(status, git2::Status::CURRENT);
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn a_partial_save_of_a_deleted_note_keeps_what_was_staged_before() {
        let (dir, backend) = repo_with_commit("partial-del-staged");
        commit_file(&dir, &backend, "d.md", "d", "add d");
        fs::write(dir.join("staged.md"), "s").unwrap();
        let mut index = backend.repo.index().unwrap();
        index.add_path(Path::new("staged.md")).unwrap();
        index.write().unwrap();
        fs::remove_file(dir.join("d.md")).unwrap();
        backend
            .commit_paths(&["d.md".to_string()], None, None)
            .unwrap();
        let tree = backend.repo.head().unwrap().peel_to_tree().unwrap();
        assert!(tree.get_name("d.md").is_none());
        assert!(tree.get_name("staged.md").is_none());
        let status = backend.repo.status_file(Path::new("staged.md")).unwrap();
        assert_eq!(status, git2::Status::INDEX_NEW);
        assert!(backend.repo.status_file(Path::new("d.md")).is_err());
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn a_partial_save_refuses_an_empty_choice_and_paths_outside_the_vault() {
        let (dir, backend) = repo_with_commit("partial-empty");
        fs::write(dir.join("b.md"), "b").unwrap();
        assert_eq!(
            backend.commit_paths(&[], None, None).unwrap_err().code,
            ErrorCode::NothingToSave
        );
        assert!(backend
            .commit_paths(&["../x.md".to_string()], None, None)
            .is_err());
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn a_partial_save_works_in_a_repository_without_a_commit() {
        let dir = temp("partial-unborn");
        let repo = Repository::init(&dir).unwrap();
        repo.config().unwrap().set_str("user.name", "A").unwrap();
        repo.config()
            .unwrap()
            .set_str("user.email", "a@b.c")
            .unwrap();
        fs::write(dir.join("a.md"), "a").unwrap();
        fs::write(dir.join("b.md"), "b").unwrap();
        let backend = Git2Backend { repo };
        backend
            .commit_paths(&["a.md".to_string()], None, None)
            .unwrap();
        let tree = backend.repo.head().unwrap().peel_to_tree().unwrap();
        assert!(tree.get_name("a.md").is_some());
        assert!(tree.get_name("b.md").is_none());
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn a_commit_leaves_out_nested_repositories_and_worktrees() {
        let (dir, backend) = repo_with_commit("nested-commit");
        nested_repo(&dir, "projects/clone");
        fs::create_dir_all(dir.join(".claude/worktrees")).unwrap();
        backend
            .repo
            .worktree("x", &dir.join(".claude/worktrees/x"), None)
            .unwrap();
        // A repository without a commit yet.
        Repository::init(dir.join("fresh")).unwrap();
        fs::write(dir.join("fresh/f.md"), "f").unwrap();
        fs::write(dir.join("projects/note.md"), "n").unwrap();
        fs::write(dir.join("a.md"), "changed").unwrap();

        backend.commit(Some("m"), None).unwrap();

        let tree = backend.repo.head().unwrap().peel_to_tree().unwrap();
        for left_out in ["projects/clone", ".claude/worktrees/x", "fresh"] {
            assert!(tree.get_path(Path::new(left_out)).is_err(), "{left_out}");
        }
        assert!(tree.get_path(Path::new("projects/note.md")).is_ok());
        assert_eq!(backend.status().unwrap().changes, vec![]);
        assert_eq!(
            backend.commit(None, None).unwrap_err().code,
            ErrorCode::NothingToSave
        );
    }

    #[test]
    fn a_recorded_submodule_stays() {
        let (dir, backend) = repo_with_commit("submodule");
        let inner = nested_repo(&dir, "sub");
        let id = inner.head().unwrap().target().unwrap();
        let mut index = backend.repo.index().unwrap();
        index.add_path(Path::new("sub")).unwrap();
        index.write().unwrap();
        backend.commit(Some("add sub"), None).unwrap();
        fs::write(dir.join("b.md"), "b").unwrap();

        backend.commit(Some("m"), None).unwrap();

        let tree = backend.repo.head().unwrap().peel_to_tree().unwrap();
        let entry = tree.get_path(Path::new("sub")).unwrap();
        assert_eq!(
            (entry.filemode(), entry.id()),
            (i32::from(git2::FileMode::Commit), id)
        );
        assert!(tree.get_path(Path::new("b.md")).is_ok());
    }

    #[test]
    fn notes_already_committed_stay_when_their_folder_becomes_a_repository() {
        let (dir, backend) = repo_with_commit("late-init");
        fs::create_dir_all(dir.join("p")).unwrap();
        commit_file(&dir, &backend, "p/note.md", "old", "note");
        nested_repo(&dir, "p");
        fs::write(dir.join("p/note.md"), "new").unwrap();
        fs::write(dir.join("b.md"), "b").unwrap();

        backend.commit(Some("m"), None).unwrap();

        let tree = backend.repo.head().unwrap().peel_to_tree().unwrap();
        let entry = tree.get_path(Path::new("p/note.md")).unwrap();
        let blob = backend.repo.find_blob(entry.id()).unwrap();
        assert_eq!(blob.content(), b"new");
        assert!(tree.get_path(Path::new("b.md")).is_ok());
    }

    #[test]
    fn commit_uses_the_default_message_and_refuses_an_empty_commit() {
        let (dir, backend) = repo_with_commit("default");
        assert_eq!(
            backend.commit(None, None).unwrap_err().code,
            ErrorCode::NothingToSave
        );
        fs::write(dir.join("b.md"), "b").unwrap();
        backend.commit(Some("  "), None).unwrap();
        let head = backend.repo.head().unwrap().peel_to_commit().unwrap();
        let message = head.message().unwrap();
        assert!(message.starts_with("vault backup: 20"), "{message}");
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn the_author_comes_from_the_git_config() {
        let (dir, backend) = repo_with_commit("author-config");
        fs::write(dir.join("b.md"), "b").unwrap();
        let fallback = Identity {
            name: "Settings".into(),
            email: "s@example.com".into(),
        };
        backend.commit(Some("m"), Some(&fallback)).unwrap();
        let head = backend.repo.head().unwrap().peel_to_commit().unwrap();
        assert_eq!(head.author().name().ok(), Some("Config Author"));
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn the_author_falls_back_to_the_settings() {
        // No identity in the repository config; isolate from the user's global config.
        let dir = temp("author-settings");
        let repo = Repository::init(&dir).unwrap();
        let empty = temp("author-settings-cfg");
        let mut cfg = git2::Config::new().unwrap();
        cfg.add_file(&empty.join("config"), git2::ConfigLevel::App, true)
            .unwrap_or(());
        repo.set_config(&cfg).unwrap();
        fs::write(dir.join("a.md"), "a").unwrap();
        let backend = Git2Backend { repo };
        let err = backend.commit(Some("m"), None).unwrap_err();
        assert_eq!(err.code, ErrorCode::NoAuthor, "{err}");
        let blank = Identity {
            name: " ".into(),
            email: "x@y".into(),
        };
        assert!(backend.commit(Some("m"), Some(&blank)).is_err());
        let fallback = Identity {
            name: "Settings".into(),
            email: "s@example.com".into(),
        };
        backend.commit(Some("m"), Some(&fallback)).unwrap();
        let head = backend.repo.head().unwrap().peel_to_commit().unwrap();
        assert_eq!(head.author().name().ok(), Some("Settings"));
        assert_eq!(head.author().email().ok(), Some("s@example.com"));
        let _ = fs::remove_dir_all(dir);
        let _ = fs::remove_dir_all(empty);
    }

    #[test]
    fn formats_timestamps_in_utc() {
        assert_eq!(format_timestamp(0), "1970-01-01 00:00:00");
        assert_eq!(format_timestamp(1_709_210_096), "2024-02-29 12:34:56");
        assert_eq!(format_timestamp(951_782_400), "2000-02-29 00:00:00");
    }
}
