//! The fast-forward of a sync keeps the changes of the working tree that are not committed yet
//! (#1589).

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
fn a_fast_forward_keeps_an_uncommitted_edit_of_a_file_the_remote_did_not_change() {
    let (_dirs, a, b) = pair("ff-keep");
    push_remote_commit(&a);
    fs::write(b.join("a.md"), "edited in b").unwrap();

    let (pulled, conflicts) = pull_rebase_keeping_both(&b, None, &stamp()).unwrap();

    assert_eq!(pulled, Pulled::FastForward);
    assert!(conflicts.is_empty());
    assert_eq!(head(&b), head(&a));
    assert_eq!(fs::read_to_string(b.join("remote.md")).unwrap(), "remote");
    assert_eq!(fs::read_to_string(b.join("a.md")).unwrap(), "edited in b");
}

#[test]
fn an_edit_after_the_commit_of_the_sync_to_a_file_the_remote_changed_survives_as_a_copy() {
    let (_dirs, a, b) = pair("ff-dirty");
    fs::write(a.join("a.md"), "from a").unwrap();
    commit_all(&a, "edit a").unwrap();
    push(&a, None).unwrap();
    // Saved after the commit at the start of the sync, before its fast-forward.
    fs::write(b.join("a.md"), "saved in b").unwrap();

    let (pulled, conflicts) = pull_rebase_keeping_both(&b, None, &stamp()).unwrap();

    assert_eq!(pulled, Pulled::Rebased);
    assert_eq!(conflicts, vec!["a.md".to_owned()]);
    assert_eq!(fs::read_to_string(b.join("a.md")).unwrap(), "from a");
    assert_eq!(
        fs::read_to_string(b.join("a (conflict 2026-11-16 mac).md")).unwrap(),
        "saved in b"
    );
    assert!(clean(&b));
    let repo = Repository::open(&b).unwrap();
    let tip = repo.head().unwrap().peel_to_commit().unwrap();
    assert_eq!(tip.parent_id(0).unwrap(), head(&a));
}

#[cfg(unix)]
#[test]
fn a_checkout_that_fails_midway_leaves_head_and_the_working_tree_at_the_old_commit() {
    use std::os::unix::fs::PermissionsExt;
    let (_dirs, a, b) = pair("ff-fail");
    fs::write(a.join("a.md"), "two").unwrap();
    fs::write(a.join("b.md"), "new").unwrap();
    fs::create_dir(a.join("sub")).unwrap();
    fs::write(a.join("sub/new.md"), "in sub").unwrap();
    commit_all(&a, "edit a, add b and sub/new").unwrap();
    push(&a, None).unwrap();
    let before = head(&b);
    fs::write(b.join("mine.md"), "not committed").unwrap();
    // `sub` cannot take a file: the checkout writes `a.md` and `b.md`, then fails.
    let sub = b.join("sub");
    fs::create_dir(&sub).unwrap();
    fs::set_permissions(&sub, fs::Permissions::from_mode(0o555)).unwrap();
    if fs::write(sub.join("probe"), "").is_ok() {
        // Running as root: permissions do not stop the checkout.
        return;
    }

    let result = pull_rebase_keeping_both(&b, None, &stamp());
    fs::set_permissions(&sub, fs::Permissions::from_mode(0o755)).unwrap();

    assert!(result.is_err());
    assert_eq!(head(&b), before);
    assert_eq!(fs::read_to_string(b.join("a.md")).unwrap(), "one");
    assert!(!b.join("b.md").exists());
    assert_eq!(
        fs::read_to_string(b.join("mine.md")).unwrap(),
        "not committed"
    );
    let repo = Repository::open(&b).unwrap();
    let changed: Vec<_> = repo
        .statuses(None)
        .unwrap()
        .iter()
        .filter(|s| !s.status().is_empty())
        .map(|s| s.path().unwrap().to_owned())
        .collect();
    assert_eq!(changed, vec!["mine.md".to_owned()]);

    let (pulled, _) = pull_rebase_keeping_both(&b, None, &stamp()).unwrap();
    assert_eq!(pulled, Pulled::FastForward);
    assert_eq!(head(&b), head(&a));
    assert_eq!(fs::read_to_string(b.join("a.md")).unwrap(), "two");
    assert_eq!(fs::read_to_string(b.join("sub/new.md")).unwrap(), "in sub");
}
