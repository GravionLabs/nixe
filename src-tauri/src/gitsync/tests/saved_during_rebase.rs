//! A note saved while a sync rebases keeps its text (#1830).

use std::path::PathBuf;

use super::*;
use crate::gitsync::probe::{self, Point};

fn read(path: PathBuf) -> String {
    fs::read_to_string(path).unwrap()
}

/// Every file of the working tree of `dir` that holds `text`.
fn files_with(dir: &Path, text: &str) -> usize {
    fs::read_dir(dir)
        .unwrap()
        .filter_map(|e| fs::read_to_string(e.unwrap().path()).ok())
        .filter(|content| content == text)
        .count()
}

/// The text of `path` in the commit HEAD.
fn committed(dir: &Path, path: &str) -> String {
    let repo = Repository::open(dir).unwrap();
    let tree = repo.head().unwrap().peel_to_tree().unwrap();
    let blob = tree.get_path(Path::new(path)).unwrap().id();
    let content = repo.find_blob(blob).unwrap().content().to_vec();
    String::from_utf8(content).unwrap()
}

fn commit_note(dir: &Path, path: &str, text: &str) {
    fs::write(dir.join(path), text).unwrap();
    commit_all(dir, &format!("write {path}")).unwrap();
}

/// Saves `text` to `path` the first time the pull reaches `at`.
fn save_once(at: Point, path: PathBuf, text: &'static str) -> impl FnMut(Point) {
    let mut saved = false;
    move |point| {
        if point == at && !saved {
            saved = true;
            fs::write(&path, text).unwrap();
        }
    }
}

#[test]
fn a_note_saved_during_the_fetch_of_diverged_branches_is_committed() {
    let (_dirs, a, b) = pair("saved-fetch");
    push_remote_commit(&a);
    commit_note(&b, "b.md", "local");

    let (pulled, conflicts) =
        probe::with(save_once(Point::Fetched, b.join("a.md"), "typed"), || {
            pull_rebase_keeping_both(&b, None, &stamp())
        })
        .unwrap();

    assert_eq!(pulled, Pulled::Rebased);
    assert!(conflicts.is_empty());
    assert_eq!(read(b.join("a.md")), "typed");
    assert_eq!(committed(&b, "a.md"), "typed");
    assert_eq!(read(b.join("remote.md")), "remote");
    assert!(clean(&b));
}

#[test]
fn a_note_saved_during_the_replay_of_a_commit_that_changes_it_survives() {
    let (_dirs, a, b) = pair("saved-replay");
    push_remote_commit(&a);
    commit_note(&b, "a.md", "local 1");
    commit_note(&b, "a.md", "local 2");

    let (pulled, _) = probe::with(save_once(Point::Replayed, b.join("a.md"), "typed"), || {
        pull_rebase_keeping_both(&b, None, &stamp())
    })
    .unwrap();

    assert_eq!(pulled, Pulled::Rebased);
    assert_eq!(read(b.join("a.md")), "typed");
    // The rebase itself leaves `a.md` as it was, so the save stays open for the next sync.
    assert_eq!(committed(&b, "a.md"), "local 2");
    assert_eq!(
        Repository::open(&b).unwrap().state(),
        git2::RepositoryState::Clean
    );
}

#[test]
fn a_note_saved_during_the_replay_that_the_remote_changed_keeps_both_versions() {
    let (_dirs, a, b) = pair("saved-replay-copy");
    commit_note(&a, "a.md", "from a");
    push(&a, None).unwrap();
    commit_note(&b, "b.md", "local");

    probe::with(save_once(Point::Replayed, b.join("a.md"), "typed"), || {
        pull_rebase_keeping_both(&b, None, &stamp())
    })
    .unwrap();

    assert_eq!(read(b.join("a.md")), "from a");
    assert_eq!(files_with(&b, "typed"), 1);
    assert_eq!(committed(&b, "a (conflict 2026-11-16 mac).md"), "typed");
    assert!(clean(&b));
}

#[test]
fn a_sync_that_meets_a_save_at_every_attempt_gives_up_and_loses_nothing() {
    let (_dirs, a, b) = pair("saved-always");
    push_remote_commit(&a);
    commit_note(&b, "b.md", "local");
    let saves = std::rc::Rc::new(std::cell::Cell::new(0));
    let (seen, path) = (saves.clone(), b.join("remote.md"));

    // The remote adds `remote.md`, so a new text there stops every checkout.
    let error = probe::with(
        move |_| {
            seen.set(seen.get() + 1);
            fs::write(&path, format!("typed {}", seen.get())).unwrap();
        },
        || pull_rebase_keeping_both(&b, None, &stamp()),
    )
    .unwrap_err();

    assert!(error.message().contains("sync again"), "{error}");
    // Bounded: one save at the fetch and a few for each attempt.
    assert!(saves.get() < 100, "{}", saves.get());
    assert_eq!(read(b.join("remote.md")), format!("typed {}", saves.get()));
    assert_eq!(read(b.join("b.md")), "local");
    let repo = Repository::open(&b).unwrap();
    assert_eq!(repo.state(), git2::RepositoryState::Clean);
    assert!(!repo.head_detached().unwrap());

    // The next sync, with no more saves, succeeds and keeps the last text.
    pull_rebase_keeping_both(&b, None, &stamp()).unwrap();
    assert_eq!(read(b.join("remote.md")), "remote");
    assert_eq!(files_with(&b, &format!("typed {}", saves.get())), 1);
}
