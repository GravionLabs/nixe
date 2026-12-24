//! The commit an operation returns and the Undo of exactly that one (#1842).

use std::fs;
use std::path::Path;

use super::changes_of;
use crate::command_error::ErrorCode;
use crate::git::test_support::repo_with_commit;
use crate::git::*;

#[test]
fn a_change_of_an_ignored_file_only_gives_no_operation() {
    let (dir, backend) = repo_with_commit("op-ignored");
    fs::write(dir.join(".gitignore"), "*.log\n").unwrap();
    backend.commit(Some("ignore"), None).unwrap();
    fs::write(dir.join("a.md"), "a2").unwrap();
    let made = commit_operation(&dir, "rename", "first", None).unwrap();
    assert_eq!(made, last_operation(&dir).unwrap());
    assert_eq!(made.clone().unwrap().message, "first");
    fs::write(dir.join("x.log"), "ignored").unwrap();
    assert_eq!(
        commit_operation(&dir, "rename", "second", None).unwrap(),
        None
    );
    assert_eq!(last_operation(&dir).unwrap(), made);
    let _ = fs::remove_dir_all(dir);
}

#[test]
fn an_undo_of_a_named_operation_is_refused_after_another_one() {
    let (dir, _backend) = repo_with_commit("op-named");
    fs::write(dir.join("a.md"), "a2").unwrap();
    let first = commit_operation(&dir, "rename", "first", None)
        .unwrap()
        .unwrap();
    fs::write(dir.join("b.md"), "b").unwrap();
    let second = commit_operation(&dir, "rename", "second", None)
        .unwrap()
        .unwrap();
    fs::write(dir.join("b.md"), "open edit").unwrap();
    let err = undo_operation(&dir, Some(&first.id), None).unwrap_err();
    assert_eq!(err.code, ErrorCode::NotLastOperation);
    // Nothing changed: no checkpoint, no undo.
    assert_eq!(last_operation(&dir).unwrap(), Some(second.clone()));
    assert_eq!(changes_of(&dir).len(), 1);
    fs::write(dir.join("b.md"), "b").unwrap();
    assert_eq!(
        undo_operation(&dir, Some(&second.id), None).unwrap(),
        second
    );
    // The older one is the last one again, so its toast may undo it.
    assert_eq!(undo_operation(&dir, Some(&first.id), None).unwrap(), first);
    assert_eq!(fs::read_to_string(dir.join("a.md")).unwrap(), "a");
    let _ = fs::remove_dir_all(dir);
}

#[test]
fn a_named_operation_is_still_found_after_a_rebase_gave_it_a_new_commit_id() {
    let (dir, backend) = repo_with_commit("op-rebased");
    fs::write(dir.join("a.md"), "a2").unwrap();
    let made = commit_operation(&dir, "rename", "first", None)
        .unwrap()
        .unwrap();
    let repo = &backend.repo;
    let commit = repo.head().unwrap().peel_to_commit().unwrap();
    let rebased = commit
        .amend(
            Some("HEAD"),
            None,
            Some(&git2::Signature::now("Other", "o@example.com").unwrap()),
            None,
            None,
            None,
        )
        .unwrap();
    assert_ne!(rebased.to_string(), made.id);
    undo_operation(&dir, Some(&made.id), None).unwrap();
    assert_eq!(fs::read_to_string(dir.join("a.md")).unwrap(), "a");
    let _ = fs::remove_dir_all(dir);
}

#[test]
fn a_discard_that_commits_nothing_offers_no_older_operation() {
    let (dir, backend) = repo_with_commit("op-discard-none");
    fs::write(dir.join("b.md"), "b").unwrap();
    commit_operation(&dir, "rename", "older", None).unwrap();
    // Staged, but the file is as saved again: a change without anything to commit.
    fs::write(dir.join("a.md"), "staged").unwrap();
    let mut index = backend.repo.index().unwrap();
    index.add_path(Path::new("a.md")).unwrap();
    index.write().unwrap();
    fs::write(dir.join("a.md"), "a").unwrap();
    assert!(discard_note(&dir, "a.md", None).is_err());
    let _ = fs::remove_dir_all(dir);
}
