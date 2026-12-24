//! A sync after one that was killed in the middle (#1591): an unfinished rebase, a detached HEAD.

use super::*;
use crate::gitsync::repair::Repair;

/// Leaves `b` as a sync killed during its rebase does: `committed` local commits replayed onto
/// the fetched remote branch, the next one applied but not committed, the rebase never finished.
pub(super) fn interrupt_rebase(b: &Path, committed: usize) {
    let repo = Repository::open(b).unwrap();
    let tip = fetch_branch(&repo, "main", None).unwrap().unwrap();
    let upstream = repo.find_annotated_commit(tip).unwrap();
    let head = repo
        .reference_to_annotated_commit(&repo.head().unwrap())
        .unwrap();
    let mut rebase = repo
        .rebase(Some(&head), Some(&upstream), None, None)
        .unwrap();
    let sig = Signature::now("T", "t@t").unwrap();
    for _ in 0..committed {
        rebase.next().unwrap().unwrap();
        rebase.commit(None, &sig, None).unwrap();
    }
    rebase.next().unwrap().unwrap();
    assert_eq!(repo.state(), git2::RepositoryState::RebaseMerge);
}

/// The text of `path` in the tree of `main` on the remote.
fn on_remote(bare: &Path, path: &str) -> Option<String> {
    let repo = Repository::open(bare).unwrap();
    let tree = repo
        .find_reference("refs/heads/main")
        .unwrap()
        .peel_to_tree()
        .unwrap();
    let entry = tree.get_path(Path::new(path)).ok()?;
    let blob = repo.find_blob(entry.id()).unwrap();
    Some(String::from_utf8(blob.content().to_vec()).unwrap())
}

/// HEAD is `main`, and `main` is what the remote has.
fn on_branch_and_pushed(b: &Path, bare: &Path) {
    let repo = Repository::open(b).unwrap();
    assert!(!repo.head_detached().unwrap());
    assert_eq!(repo.head().unwrap().name().ok(), Some("refs/heads/main"));
    assert_eq!(
        repo.refname_to_id("refs/heads/main").unwrap(),
        Repository::open(bare)
            .unwrap()
            .refname_to_id("refs/heads/main")
            .unwrap()
    );
}

#[test]
fn the_repair_keeps_a_nested_repository() {
    let (dirs, a, b) = pair("mid-rebase-nested");
    crate::git::test_support::nested_repo(&b, "clone");
    fs::write(b.join("y.md"), "y").unwrap();
    crate::git::vault_commit(&b, Some("add y"), Some(&ident())).unwrap();
    push_remote_commit(&a);
    interrupt_rebase(&b, 0);
    fs::write(b.join("z.md"), "z").unwrap();

    let report = sync_vault(&b, Some(&ident()), &credentials::MemoryStore::default()).unwrap();

    assert_eq!(report.repaired, vec![Repair::InterruptedRebase]);
    assert_eq!(
        fs::read_to_string(b.join("clone/inner.md")).unwrap(),
        "inner"
    );
    assert!(Repository::open(b.join("clone")).unwrap().head().is_ok());
    assert_eq!(on_remote(&dirs[0], "z.md").as_deref(), Some("z"));
    assert_eq!(on_remote(&dirs[0], "clone"), None);
}

#[test]
fn a_sync_left_in_the_middle_of_its_rebase_is_cleaned_up_and_pushes_the_local_commits() {
    let (dirs, a, b) = pair("mid-rebase");
    fs::write(b.join("y.md"), "y").unwrap();
    commit_all(&b, "add y").unwrap();
    push_remote_commit(&a);
    interrupt_rebase(&b, 0);

    // Before the repair every sync failed with "there is an existing rebase in progress".
    let report = sync_vault(&b, Some(&ident()), &credentials::MemoryStore::default()).unwrap();

    assert_eq!(report.repaired, vec![Repair::InterruptedRebase]);
    assert!(
        !report.committed && report.pulled && report.pushed,
        "{report:?}"
    );
    assert!(clean(&b));
    on_branch_and_pushed(&b, &dirs[0]);
    assert_eq!(on_remote(&dirs[0], "y.md").as_deref(), Some("y"));
    assert_eq!(on_remote(&dirs[0], "remote.md").as_deref(), Some("remote"));
    // The next sync has nothing left to repair.
    assert_eq!(
        sync_vault(&b, Some(&ident()), &credentials::MemoryStore::default()).unwrap(),
        SyncReport::default()
    );
}

#[test]
fn what_was_written_and_committed_during_the_interruption_ends_up_on_the_branch() {
    let (dirs, a, b) = pair("mid-rebase-edits");
    fs::write(b.join("y.md"), "y").unwrap();
    commit_all(&b, "add y").unwrap();
    fs::write(b.join("z.md"), "z").unwrap();
    commit_all(&b, "add z").unwrap();
    push_remote_commit(&a);
    // `add y` was replayed and committed, `add z` applied only.
    interrupt_rebase(&b, 1);
    // A sync before the repair committed on the detached HEAD; then the user went on writing.
    fs::write(b.join("committed.md"), "committed").unwrap();
    commit_all(&b, "made on the detached HEAD").unwrap();
    fs::write(b.join("y.md"), "y edited").unwrap();
    fs::write(b.join("new.md"), "new").unwrap();

    let report = sync_vault(&b, Some(&ident()), &credentials::MemoryStore::default()).unwrap();

    assert_eq!(report.repaired, vec![Repair::InterruptedRebase]);
    assert!(report.committed && report.pushed, "{report:?}");
    assert!(report.conflicts.is_empty(), "{report:?}");
    assert!(clean(&b));
    on_branch_and_pushed(&b, &dirs[0]);
    for (path, text) in [
        ("y.md", "y edited"),
        ("z.md", "z"),
        ("committed.md", "committed"),
        ("new.md", "new"),
        ("remote.md", "remote"),
        ("a.md", "one"),
    ] {
        assert_eq!(on_remote(&dirs[0], path).as_deref(), Some(text), "{path}");
    }
}

#[test]
fn an_edit_during_the_interruption_that_meets_the_branch_keeps_both_versions() {
    let (dirs, a, b) = pair("mid-rebase-conflict");
    fs::write(b.join("y.md"), "y").unwrap();
    commit_all(&b, "add y").unwrap();
    push_remote_commit(&a);
    interrupt_rebase(&b, 0);
    // remote.md came with the rebase; the branch itself does not have it yet.
    fs::write(b.join("remote.md"), "edited while interrupted").unwrap();

    let report = sync_vault(&b, Some(&ident()), &credentials::MemoryStore::default()).unwrap();

    assert_eq!(report.repaired, vec![Repair::InterruptedRebase]);
    assert!(report.pushed, "{report:?}");
    assert!(clean(&b));
    on_branch_and_pushed(&b, &dirs[0]);
    let texts: Vec<String> = fs::read_dir(&b)
        .unwrap()
        .flatten()
        .filter(|e| e.file_name().to_string_lossy().starts_with("remote"))
        .map(|e| fs::read_to_string(e.path()).unwrap())
        .collect();
    assert!(
        texts.contains(&"edited while interrupted".to_owned()),
        "{texts:?}"
    );
    assert!(texts.contains(&"remote".to_owned()), "{texts:?}");
}

#[test]
fn commits_on_a_detached_head_end_up_on_the_branch_and_are_pushed() {
    let (dirs, _a, b) = pair("detached");
    let repo = Repository::open(&b).unwrap();
    repo.set_head_detached(repo.refname_to_id("HEAD").unwrap())
        .unwrap();
    fs::write(b.join("x.md"), "x").unwrap();
    commit_all(&b, "add x on the detached HEAD").unwrap();
    fs::write(b.join("open.md"), "open").unwrap();

    let report = sync_vault(&b, Some(&ident()), &credentials::MemoryStore::default()).unwrap();

    assert_eq!(report.repaired, vec![Repair::DetachedHead]);
    assert!(report.committed && report.pushed, "{report:?}");
    assert!(clean(&b));
    on_branch_and_pushed(&b, &dirs[0]);
    assert_eq!(on_remote(&dirs[0], "x.md").as_deref(), Some("x"));
    assert_eq!(on_remote(&dirs[0], "open.md").as_deref(), Some("open"));
}

#[test]
fn a_detached_head_that_continues_no_branch_fails_and_is_left_as_it_is() {
    let (dirs, _a, b) = pair("detached-astray");
    let repo = Repository::open(&b).unwrap();
    let first = repo.refname_to_id("HEAD").unwrap();
    fs::write(b.join("x.md"), "x").unwrap();
    commit_all(&b, "add x").unwrap();
    repo.set_head_detached(first).unwrap();
    repo.checkout_head(Some(git2::build::CheckoutBuilder::new().force()))
        .unwrap();
    fs::write(b.join("other.md"), "other").unwrap();
    commit_all(&b, "add other on the detached HEAD").unwrap();
    let detached = repo.refname_to_id("HEAD").unwrap();

    let error = sync_vault(&b, Some(&ident()), &credentials::MemoryStore::default()).unwrap_err();

    assert!(error.detail.starts_with("repair-failed:"), "{error}");
    assert_eq!(error.code, crate::command_error::ErrorCode::RepairFailed);
    assert!(
        error.params["reason"].starts_with("HEAD is detached"),
        "{error}"
    );
    assert!(repo.head_detached().unwrap());
    assert_eq!(repo.refname_to_id("HEAD").unwrap(), detached);
    assert_eq!(on_remote(&dirs[0], "other.md"), None);
}
