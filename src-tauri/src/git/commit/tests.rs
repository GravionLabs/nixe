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
