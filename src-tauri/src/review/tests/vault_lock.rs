//! Finishing a review takes the lock of the vault (#1658): it waits for the holder and then runs,
//! or gives the busy error after the timeout and changes nothing.

use super::*;
use crate::git::lock::{probe, VAULT_BUSY};
use std::thread;
use std::time::Duration;

fn accepted_branch(name: &str) -> (TestDir, Repository) {
    let (dir, repo) = init(name);
    commit(&dir, &repo, &[("a.md", Some(BASE))], "init");
    on_branch(&dir, &repo, "claude/x", &[("a.md", Some(THEIRS))]);
    (dir, repo)
}

#[test]
fn a_review_finish_during_a_held_lock_gets_the_busy_error_and_changes_nothing() {
    let (dir, repo) = accepted_branch("lock-busy");
    let head = repo.head().unwrap().target().unwrap();
    let holder = probe::hold(&dir);

    let out = probe::with_timeout(Duration::from_millis(50), || {
        finish(
            &dir,
            &repo,
            &[note("a.md", vec![accept(0), accept(1)])],
            true,
        )
    });

    let err = out.unwrap_err();
    assert!(err.starts_with(VAULT_BUSY), "{err}");
    assert_eq!(repo.head().unwrap().target().unwrap(), head);
    assert_eq!(fs::read_to_string(dir.join("a.md")).unwrap(), BASE);
    assert!(repo.find_branch("claude/x", BranchType::Local).is_ok());
    drop(holder);
}

#[test]
fn a_review_finish_during_a_held_lock_waits_and_then_runs() {
    let (dir, repo) = accepted_branch("lock-wait");
    let tip = tip(&repo, "claude/x");
    let holder = probe::hold(&dir);

    let root = dir.to_path_buf();
    let finishing = thread::spawn(move || {
        review_finish(
            &root,
            "claude/x",
            &tip,
            &[note("a.md", vec![accept(0), accept(1)])],
            true,
            None,
            &MemoryStore::default(),
        )
    });
    thread::sleep(Duration::from_millis(100));
    assert!(!finishing.is_finished(), "it ran while the lock was held");
    assert_eq!(fs::read_to_string(dir.join("a.md")).unwrap(), BASE);
    drop(holder);

    let out = finishing.join().unwrap().unwrap();
    assert_eq!(out.applied, vec!["a.md"]);
    assert!(out.branch_deleted);
    assert_eq!(fs::read_to_string(dir.join("a.md")).unwrap(), THEIRS);
}
