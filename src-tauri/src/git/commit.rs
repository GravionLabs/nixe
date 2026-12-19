//! Commits of the vault: all changes or chosen notes, and the author.

use std::path::Path;
use std::time::{SystemTime, UNIX_EPOCH};

use git2::{IndexAddOption, Repository, Signature};

use super::{e, Git2Backend, GitBackend, Identity};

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

/// The author of a commit in `repo`: `user.name` and `user.email` of its Git config, else
/// `fallback` (the identity of the settings, or a fixed one such as that of `nixe mcp`).
pub(crate) fn signature(
    repo: &Repository,
    fallback: Option<&Identity>,
) -> Result<Signature<'static>, String> {
    match repo.signature() {
        Ok(sig) => Ok(sig),
        Err(_) => {
            let id = fallback
                .filter(|i| !i.name.trim().is_empty() && !i.email.trim().is_empty())
                .ok_or(
                    "no author: set user.name and user.email in the Git config or in the settings",
                )?;
            Signature::now(id.name.trim(), id.email.trim()).map_err(e)
        }
    }
}

impl Git2Backend {
    /// Stages all changes and commits; `GitBackend::commit` calls it.
    pub(super) fn commit_all(
        &self,
        message: Option<&str>,
        fallback: Option<&Identity>,
    ) -> Result<String, String> {
        let repo = &self.repo;
        let mut index = repo.index().map_err(e)?;
        index
            .add_all(["*"], IndexAddOption::DEFAULT, None)
            .map_err(e)?;
        // `add_all` does not stage deletions.
        index.update_all(["*"], None).map_err(e)?;
        index.write().map_err(e)?;
        self.commit_index(&mut index, message, fallback)
    }

    /// Commits only the given paths; `GitBackend::commit_paths` calls it.
    pub(super) fn commit_selected(
        &self,
        paths: &[String],
        message: Option<&str>,
        fallback: Option<&Identity>,
    ) -> Result<String, String> {
        let repo = &self.repo;
        let mut index = repo.index().map_err(e)?;
        // Start from the saved state, so nothing staged earlier slips in.
        match repo.head().ok().and_then(|h| h.peel_to_tree().ok()) {
            Some(tree) => index.read_tree(&tree).map_err(e)?,
            None => index.clear().map_err(e)?,
        }
        let workdir = repo
            .workdir()
            .ok_or("the repository has no working directory")?;
        for path in paths {
            let rel = Path::new(path);
            if rel.is_absolute()
                || rel
                    .components()
                    .any(|c| matches!(c, std::path::Component::ParentDir))
            {
                return Err(format!("not a path of the vault: {path}"));
            }
            if workdir.join(rel).is_file() {
                index.add_path(rel).map_err(e)?;
            } else if index.get_path(rel, 0).is_some() {
                index.remove_path(rel).map_err(e)?;
            }
        }
        index.write().map_err(e)?;
        self.commit_index(&mut index, message, fallback)
    }

    /// Writes the tree of the index as a commit on HEAD.
    fn commit_index(
        &self,
        index: &mut git2::Index,
        message: Option<&str>,
        fallback: Option<&Identity>,
    ) -> Result<String, String> {
        let repo = &self.repo;
        let tree = repo.find_tree(index.write_tree().map_err(e)?).map_err(e)?;
        let parent = repo.head().ok().and_then(|h| h.peel_to_commit().ok());
        if let Some(p) = &parent {
            if p.tree_id() == tree.id() {
                return Err("nothing to commit".into());
            }
        } else if tree.is_empty() {
            return Err("nothing to commit".into());
        }
        let sig = signature(repo, fallback)?;
        let message = message
            .map(str::trim)
            .filter(|m| !m.is_empty())
            .map(str::to_owned)
            .unwrap_or_else(default_message);
        let parents: Vec<&git2::Commit> = parent.iter().collect();
        let oid = repo
            .commit(Some("HEAD"), &sig, &sig, &message, &tree, &parents)
            .map_err(e)?;
        Ok(oid.to_string())
    }
}

pub fn vault_commit(
    root: &Path,
    message: Option<&str>,
    fallback: Option<&Identity>,
) -> Result<String, String> {
    super::lock::locked(root, || {
        Git2Backend::open(root)
            .ok_or_else(|| "the vault is not a Git repository".to_string())?
            .commit(message, fallback)
    })
}

/// Commits only the notes at `paths`; the other changes stay open (#326).
pub fn vault_commit_paths(
    root: &Path,
    paths: &[String],
    message: Option<&str>,
    fallback: Option<&Identity>,
) -> Result<String, String> {
    super::lock::locked(root, || {
        Git2Backend::open(root)
            .ok_or_else(|| "the vault is not a Git repository".to_string())?
            .commit_paths(paths, message, fallback)
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::git::test_support::{commit_file, repo_with_commit, temp};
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
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn a_partial_save_refuses_an_empty_choice_and_paths_outside_the_vault() {
        let (dir, backend) = repo_with_commit("partial-empty");
        fs::write(dir.join("b.md"), "b").unwrap();
        assert_eq!(
            backend.commit_paths(&[], None, None).unwrap_err(),
            "nothing to commit"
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
    fn commit_uses_the_default_message_and_refuses_an_empty_commit() {
        let (dir, backend) = repo_with_commit("default");
        assert_eq!(backend.commit(None, None).unwrap_err(), "nothing to commit");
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
        assert!(err.contains("no author"), "{err}");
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
