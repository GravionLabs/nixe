//! Undo after a sync rebased the undone operation (#1592).

use super::*;

/// Renames `from` to `to` in `root` as one vault operation (its commit carries the trailers).
fn rename_operation(root: &Path, from: &str, to: &str) {
    crate::vault::ops::commit_around(
        root,
        "rename",
        Some(&ident()),
        || fs::rename(root.join(from), root.join(to)).map_err(|e| e.to_string()),
        |_| ("rename", format!("rename: {from} -> {to}")),
    )
    .unwrap();
}

/// `a` pushes a commit that `b` has not seen, so the next sync of `b` rebases.
fn push_remote_commit(a: &Path) {
    fs::write(a.join("remote.md"), "remote").unwrap();
    commit_all(a, "remote commit").unwrap();
    push(a, None).unwrap();
}

#[test]
fn an_undone_operation_is_not_offered_again_after_a_sync_rebased_it() {
    let (_dirs, a, b) = pair("undo-rebase");
    rename_operation(&b, "a.md", "renamed.md");
    crate::git::undo_operation(&b, Some(&ident())).unwrap();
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
    assert!(crate::git::undo_operation(&b, Some(&ident())).is_err());
    assert_eq!(fs::read_to_string(b.join("a.md")).unwrap(), "one");
}

#[test]
fn after_a_rebased_undo_the_older_operation_is_the_next_to_undo() {
    let (_dirs, a, b) = pair("undo-older");
    fs::write(b.join("c.md"), "c").unwrap();
    commit_all(&b, "add c").unwrap();
    rename_operation(&b, "c.md", "d.md");
    rename_operation(&b, "a.md", "renamed.md");
    crate::git::undo_operation(&b, Some(&ident())).unwrap();
    push_remote_commit(&a);
    sync_vault(&b, Some(&ident()), &credentials::MemoryStore::default()).unwrap();
    let next = crate::git::last_operation(&b).unwrap().unwrap();
    assert_eq!(next.message, "rename: c.md -> d.md");
    crate::git::undo_operation(&b, Some(&ident())).unwrap();
    assert_eq!(fs::read_to_string(b.join("c.md")).unwrap(), "c");
    assert!(!b.join("d.md").exists());
    assert_eq!(fs::read_to_string(b.join("a.md")).unwrap(), "one");
    assert_eq!(fs::read_to_string(b.join("remote.md")).unwrap(), "remote");
    assert_eq!(crate::git::last_operation(&b).unwrap(), None);
}
