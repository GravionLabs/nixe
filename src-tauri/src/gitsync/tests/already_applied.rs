//! The same change committed on two devices: the rebase skips the local commit the remote
//! already has instead of failing with "this patch has already been applied" (#1590).

use super::*;

fn head(dir: &Path) -> git2::Oid {
    Repository::open(dir)
        .unwrap()
        .head()
        .unwrap()
        .target()
        .unwrap()
}

#[test]
fn pull_rebase_skips_a_commit_the_remote_already_has() {
    let (_dirs, a, b) = pair("applied");
    fs::write(a.join("x.md"), "x").unwrap();
    commit_all(&a, "add x").unwrap();
    push(&a, None).unwrap();
    fs::write(b.join("x.md"), "x").unwrap();
    commit_all(&b, "add x on b").unwrap();
    assert_eq!(pull_rebase(&b, None).unwrap(), Pulled::Rebased);
    // No empty commit: b now stands on a's commit.
    assert_eq!(head(&b), head(&a));
    assert_eq!(fs::read_to_string(b.join("x.md")).unwrap(), "x");
    assert!(clean(&b));
}

#[test]
fn pull_rebase_keeps_a_commit_that_only_partly_overlaps_the_remote() {
    let (_dirs, a, b) = pair("overlap");
    fs::write(a.join("x.md"), "x").unwrap();
    commit_all(&a, "add x").unwrap();
    push(&a, None).unwrap();
    fs::write(b.join("x.md"), "x").unwrap();
    fs::write(b.join("y.md"), "y").unwrap();
    commit_all(&b, "add x and y").unwrap();
    assert_eq!(pull_rebase(&b, None).unwrap(), Pulled::Rebased);
    let repo = Repository::open(&b).unwrap();
    let tip = repo.head().unwrap().peel_to_commit().unwrap();
    assert_eq!(tip.message().unwrap(), "add x and y");
    assert_eq!(tip.parent_id(0).unwrap(), head(&a));
    assert!(b.join("y.md").exists());
    assert!(clean(&b));
}

#[test]
fn sync_of_an_identical_change_on_two_devices_succeeds_without_an_empty_commit() {
    let (_dirs, a, b) = pair("same-change");
    let store = credentials::MemoryStore::default();
    fs::write(a.join("x.md"), "x").unwrap();
    commit_all(&a, "add x").unwrap();
    push(&a, None).unwrap();
    fs::write(b.join("x.md"), "x").unwrap();
    let report = sync_vault(&b, Some(&ident()), &store).unwrap();
    assert!(report.committed && report.pulled && !report.pushed);
    assert!(report.conflicts.is_empty());
    assert_eq!(head(&b), head(&a));
    assert!(clean(&b));
    // The next sync has nothing to do instead of failing again.
    assert_eq!(
        sync_vault(&b, Some(&ident()), &store).unwrap(),
        SyncReport::default()
    );
}
