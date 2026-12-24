//! Undo after a sync rebased the operation and its undo (#1592).

use super::*;

#[test]
fn an_undone_operation_is_not_offered_again_after_a_sync_rebased_it() {
    let (_dirs, a, b) = pair("undo-rebase");
    rename_operation(&b, "a.md", "renamed.md");
    crate::git::undo_operation(&b, None, Some(&ident())).unwrap();
    let repo = Repository::open(&b).unwrap();
    let undo_before = repo.refname_to_id("HEAD").unwrap();
    push_remote_commit(&a);

    let report = sync_vault(&b, Some(&ident()), &credentials::MemoryStore::default()).unwrap();

    // The rename and its undo were replayed on the remote commit: both have new ids.
    assert!(report.pulled && report.pushed, "{report:?}");
    let head = repo.refname_to_id("HEAD").unwrap();
    assert_ne!(head, undo_before);
    assert!(!repo.graph_descendant_of(head, undo_before).unwrap());
    assert_eq!(crate::git::last_operation(&b).unwrap(), None);
    assert!(crate::git::undo_operation(&b, None, Some(&ident())).is_err());
    assert_eq!(fs::read_to_string(b.join("a.md")).unwrap(), "one");
}

#[test]
fn after_a_rebased_undo_the_older_operation_is_the_next_to_undo() {
    let (_dirs, a, b) = pair("undo-older");
    fs::write(b.join("c.md"), "c").unwrap();
    commit_all(&b, "add c").unwrap();
    rename_operation(&b, "c.md", "d.md");
    rename_operation(&b, "a.md", "renamed.md");
    crate::git::undo_operation(&b, None, Some(&ident())).unwrap();
    push_remote_commit(&a);
    sync_vault(&b, Some(&ident()), &credentials::MemoryStore::default()).unwrap();
    let next = crate::git::last_operation(&b).unwrap().unwrap();
    assert_eq!(next.message, "rename: c.md -> d.md");
    crate::git::undo_operation(&b, None, Some(&ident())).unwrap();
    assert_eq!(fs::read_to_string(b.join("c.md")).unwrap(), "c");
    assert!(!b.join("d.md").exists());
    assert_eq!(fs::read_to_string(b.join("a.md")).unwrap(), "one");
    assert_eq!(fs::read_to_string(b.join("remote.md")).unwrap(), "remote");
    assert_eq!(crate::git::last_operation(&b).unwrap(), None);
}
