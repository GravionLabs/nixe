//! The lock of the vault (#1588) seen from the Git writers: a sync and a commit in parallel run
//! one after the other, and a writer that waits too long gets the busy error and changes nothing.

use super::*;
use crate::command_error::{CommandError, ErrorCode};
use crate::git::lock::{probe, VAULT_BUSY};
use std::sync::{Arc, Barrier};
use std::thread;
use std::time::Duration;

fn head(dir: &Path) -> git2::Oid {
    Repository::open(dir)
        .unwrap()
        .refname_to_id("HEAD")
        .unwrap()
}

fn busy<T: std::fmt::Debug>(result: Result<T, CommandError>) -> bool {
    matches!(&result, Err(e) if e.code == ErrorCode::VaultBusy && e.detail.starts_with(VAULT_BUSY))
}

/// `busy` for a writer of another module that still returns the text.
fn busy_text<T: std::fmt::Debug>(result: Result<T, String>) -> bool {
    matches!(&result, Err(e) if e.starts_with(VAULT_BUSY))
}

#[test]
fn a_sync_and_a_commit_in_parallel_threads_run_one_after_the_other() {
    let (_dirs, a, b) = pair("lock-parallel");
    push_remote_commit(&a);
    fs::write(b.join("local.md"), "local").unwrap();
    fs::write(b.join("other.md"), "other").unwrap();
    // Each take keeps the lock 150 ms longer: without the lock the two would overlap.
    probe::watch(&b, Duration::from_millis(150));
    let start = Arc::new(Barrier::new(2));

    let (root, go) = (b.clone(), Arc::clone(&start));
    let sync = thread::Builder::new()
        .name("sync".into())
        .spawn(move || {
            go.wait();
            sync_vault(&root, Some(&ident()), &credentials::MemoryStore::default())
        })
        .unwrap();
    let (root, go) = (b.clone(), Arc::clone(&start));
    let commit = thread::Builder::new()
        .name("commit".into())
        .spawn(move || {
            go.wait();
            crate::git::vault_commit(&root, Some("save"), Some(&ident()))
        })
        .unwrap();
    let synced = sync.join().unwrap();
    let committed = commit.join().unwrap();

    let log = probe::log(&b);
    assert!(
        log == ["in sync", "out sync", "in commit", "out commit"]
            || log == ["in commit", "out commit", "in sync", "out sync"],
        "{log:?}"
    );
    let report = synced.unwrap();
    assert!(report.pulled && report.pushed, "{report:?}");
    // The commit came first (its note is in the sync) or found nothing left to commit.
    assert!(
        committed.is_ok() || committed == Err("nothing to commit".into()),
        "{committed:?}"
    );
    assert!(clean(&b));
    for file in ["local.md", "remote.md"] {
        assert!(b.join(file).exists(), "{file}");
    }
}

#[test]
fn writers_that_wait_past_the_timeout_get_the_busy_error_and_change_nothing() {
    let (_dirs, a, b) = pair("lock-busy");
    rename_operation(&b, "a.md", "renamed.md");
    push_remote_commit(&a);
    fs::write(b.join("open.md"), "open").unwrap();
    let before = head(&b);
    let holder = probe::hold(&b);

    probe::with_timeout(Duration::from_millis(50), || {
        let store = credentials::MemoryStore::default();
        assert!(busy(sync_vault(&b, Some(&ident()), &store)));
        assert!(busy(crate::git::undo_operation(&b, None, Some(&ident()))));
        assert!(busy(crate::git::vault_commit(&b, None, Some(&ident()))));
        assert!(busy(crate::git::vault_commit_paths(
            &b,
            &["open.md".into()],
            None,
            Some(&ident())
        )));
        assert!(busy(crate::git::checkpoint(&b, "test", Some(&ident()))));
        assert!(busy(crate::git::commit_operation(
            &b,
            "rename",
            "rename: x -> y",
            Some(&ident())
        )));
        assert!(busy(crate::git::discard_note(
            &b,
            "open.md",
            Some(&ident())
        )));
        assert!(busy(crate::git::restore_note(
            &b,
            "renamed.md",
            "a.md",
            "HEAD~1",
            Some(&ident())
        )));
        let ran = std::cell::Cell::new(false);
        assert!(busy_text(crate::vault::ops::commit_around(
            &b,
            "rename",
            Some(&ident()),
            || {
                ran.set(true);
                Ok(())
            },
            |_| ("rename", "rename".into())
        )));
        assert!(!ran.get(), "the operation ran without the lock");
        let replace = crate::vault::replace::Options {
            find: "open".into(),
            replace: "replaced".into(),
            regex: false,
            case_sensitive: false,
            whole_word: false,
        };
        assert!(busy_text(crate::vault::replace::apply_with_checkpoint(
            &b,
            &replace,
            &Default::default(),
            Some(&ident())
        )));
    });

    assert_eq!(head(&b), before);
    assert_eq!(fs::read_to_string(b.join("open.md")).unwrap(), "open");
    assert!(!b.join("remote.md").exists());
    drop(holder);
    // Once the lock is free the writers run again.
    let undone = crate::git::undo_operation(&b, None, Some(&ident())).unwrap();
    assert_eq!(undone.message, "rename: a.md -> renamed.md");
}
