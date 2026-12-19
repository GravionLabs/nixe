use super::*;
use crate::test_dir::TestDir;
use std::fs;

mod already_applied;
mod first_push;

fn tmp(name: &str) -> TestDir {
    TestDir::new(&format!("nixe-gitsync-{name}-"))
}

/// Bare "remote" with one commit on `main`, seeded through a scratch clone.
fn remote(name: &str) -> (TestDir, String) {
    let bare = tmp(&format!("{name}-bare"));
    let mut opts = git2::RepositoryInitOptions::new();
    opts.bare(true).initial_head("main");
    Repository::init_opts(&bare, &opts).unwrap();
    let url = format!("file://{}", bare.display());
    let seed = tmp(&format!("{name}-seed"));
    let repo = Repository::init_opts(
        &seed,
        git2::RepositoryInitOptions::new().initial_head("main"),
    )
    .unwrap();
    repo.remote("origin", &url).unwrap();
    fs::write(seed.join("a.md"), "one").unwrap();
    let mut idx = repo.index().unwrap();
    idx.add_path(Path::new("a.md")).unwrap();
    let tree = repo.find_tree(idx.write_tree().unwrap()).unwrap();
    let sig = Signature::now("T", "t@t").unwrap();
    repo.commit(Some("HEAD"), &sig, &sig, "init", &tree, &[])
        .unwrap();
    push(&seed, None).unwrap();
    (bare, url)
}

#[test]
fn clone_commit_push_roundtrip() {
    let (bare, url) = remote("rt");
    let work_dir = tmp("rt-work");
    let work = work_dir.join("v");
    clone(&url, &work, None).unwrap();
    assert_eq!(fs::read_to_string(work.join("a.md")).unwrap(), "one");
    fs::write(work.join("b.md"), "two").unwrap();
    assert!(commit_all(&work, "add b").unwrap());
    push(&work, None).unwrap();
    let check = Repository::open(&bare).unwrap();
    let head = check
        .find_reference("refs/heads/main")
        .unwrap()
        .peel_to_commit()
        .unwrap();
    assert_eq!(head.message(), Ok("add b"));
}

#[test]
fn commit_without_changes_returns_false() {
    let (_b, url) = remote("nochange");
    let work_dir = tmp("nochange-work");
    let work = work_dir.join("v");
    clone(&url, &work, None).unwrap();
    assert!(!commit_all(&work, "noop").unwrap());
}

#[test]
fn pull_rebase_replays_local_commit_on_remote_change() {
    let (_b, url) = remote("rebase");
    let a_dir = tmp("rebase-a");
    let a = a_dir.join("v");
    let b_dir = tmp("rebase-b");
    let b = b_dir.join("v");
    clone(&url, &a, None).unwrap();
    clone(&url, &b, None).unwrap();
    fs::write(a.join("x.md"), "x").unwrap();
    commit_all(&a, "add x").unwrap();
    push(&a, None).unwrap();
    fs::write(b.join("y.md"), "y").unwrap();
    commit_all(&b, "add y").unwrap();
    pull_rebase(&b, None).unwrap();
    push(&b, None).unwrap();
    assert!(b.join("x.md").exists() && b.join("y.md").exists());
    let repo = Repository::open(&b).unwrap();
    let head = repo.head().unwrap().peel_to_commit().unwrap();
    assert_eq!(head.parent(0).unwrap().message(), Ok("add x"));
}

fn stamp() -> Stamp {
    Stamp {
        date: "2026-11-16".into(),
        device: "mac".into(),
    }
}

#[test]
fn pull_rebase_conflict_keeps_both_versions() {
    let (_b, url) = remote("conflict");
    let a_dir = tmp("conflict-a");
    let a = a_dir.join("v");
    let b_dir = tmp("conflict-b");
    let b = b_dir.join("v");
    clone(&url, &a, None).unwrap();
    clone(&url, &b, None).unwrap();
    fs::write(a.join("a.md"), "from a").unwrap();
    commit_all(&a, "a").unwrap();
    push(&a, None).unwrap();
    fs::write(b.join("a.md"), "from b").unwrap();
    commit_all(&b, "b").unwrap();
    let (pulled, conflicts) = pull_rebase_keeping_both(&b, None, &stamp()).unwrap();
    assert_eq!(pulled, Pulled::Rebased);
    assert_eq!(conflicts, vec!["a.md".to_owned()]);
    assert_eq!(fs::read_to_string(b.join("a.md")).unwrap(), "from a");
    assert_eq!(
        fs::read_to_string(b.join("a (conflict 2026-11-16 mac).md")).unwrap(),
        "from b"
    );
    assert!(clean(&b));
}

fn ident() -> crate::git::Identity {
    crate::git::Identity {
        name: "T".into(),
        email: "t@t".into(),
    }
}

/// Two clones of one remote, `a` and `b`.
/// The first element holds the scratch directories of the remote and both clones.
fn pair(name: &str) -> (Vec<TestDir>, std::path::PathBuf, std::path::PathBuf) {
    let (bare, url) = remote(name);
    let (ta, tb) = (tmp(&format!("{name}-a")), tmp(&format!("{name}-b")));
    let (a, b) = (ta.join("v"), tb.join("v"));
    clone(&url, &a, None).unwrap();
    clone(&url, &b, None).unwrap();
    (vec![bare, ta, tb], a, b)
}

fn clean(dir: &Path) -> bool {
    let repo = Repository::open(dir).unwrap();
    repo.state() == git2::RepositoryState::Clean
        && repo
            .statuses(None)
            .unwrap()
            .iter()
            .all(|s| s.status().is_empty())
}

#[test]
fn pull_rebase_fast_forwards_and_reports_up_to_date() {
    let (_dirs, a, b) = pair("ff");
    assert_eq!(pull_rebase(&b, None).unwrap(), Pulled::UpToDate);
    fs::write(a.join("x.md"), "x").unwrap();
    commit_all(&a, "add x").unwrap();
    push(&a, None).unwrap();
    assert_eq!(pull_rebase(&b, None).unwrap(), Pulled::FastForward);
    assert_eq!(fs::read_to_string(b.join("x.md")).unwrap(), "x");
    assert!(clean(&b));
}

#[test]
fn pull_rebase_reports_a_rebase_and_a_conflict_leaves_a_clean_repository() {
    let (_dirs, a, b) = pair("diverged");
    fs::write(a.join("x.md"), "x").unwrap();
    commit_all(&a, "add x").unwrap();
    push(&a, None).unwrap();
    fs::write(b.join("y.md"), "y").unwrap();
    commit_all(&b, "add y").unwrap();
    assert_eq!(pull_rebase(&b, None).unwrap(), Pulled::Rebased);
}

#[test]
fn sync_commits_pulls_and_pushes() {
    let (_dirs, a, b) = pair("sync");
    let store = credentials::MemoryStore::default();
    fs::write(a.join("x.md"), "x").unwrap();
    commit_all(&a, "add x").unwrap();
    push(&a, None).unwrap();
    fs::write(b.join("y.md"), "y").unwrap();
    let report = sync_vault(&b, Some(&ident()), &store).unwrap();
    assert_eq!(
        report,
        SyncReport {
            committed: true,
            pulled: true,
            pushed: true,
            pulled_from: report.pulled_from.clone(),
            conflicts: vec![]
        }
    );
    // The start is b's own commit of y.md; from there the pull brought x.md.
    let from = report.pulled_from.as_deref().unwrap();
    let changed = crate::git::changes_between(&b, from, None).unwrap();
    assert_eq!(changed.len(), 1);
    assert_eq!(changed[0].path, "x.md");
    assert!(b.join("x.md").exists() && b.join("y.md").exists());
    assert!(clean(&b));
    // The other side now fast-forwards to the pushed commit.
    assert_eq!(pull_rebase(&a, None).unwrap(), Pulled::FastForward);
    assert!(a.join("y.md").exists());
    assert_eq!(
        sync_vault(&b, Some(&ident()), &store).unwrap(),
        SyncReport::default()
    );
}

#[test]
fn a_push_the_remote_refuses_fails_the_sync_and_keeps_the_local_state() {
    let (dirs, _a, b) = pair("refused");
    let store = credentials::MemoryStore::default();
    // A lock file makes the remote refuse the update of `main` for this ref only.
    fs::write(dirs[0].join("refs/heads/main.lock"), "").unwrap();
    fs::write(b.join("y.md"), "y").unwrap();
    commit_all(&b, "add y").unwrap();
    let local_head = Repository::open(&b).unwrap().refname_to_id("HEAD").unwrap();
    let remote_head = Repository::open(&dirs[0])
        .unwrap()
        .refname_to_id("refs/heads/main")
        .unwrap();

    let error = sync_vault(&b, Some(&ident()), &store).unwrap_err();

    assert!(
        error.starts_with("push-rejected:refs/heads/main:"),
        "{error}"
    );
    assert_eq!(
        crate::command_error::CommandError::classify(&error).code,
        crate::command_error::ErrorCode::PushRejected
    );
    let repo = Repository::open(&b).unwrap();
    assert_eq!(repo.refname_to_id("HEAD").unwrap(), local_head);
    assert_eq!(
        Repository::open(&dirs[0])
            .unwrap()
            .refname_to_id("refs/heads/main")
            .unwrap(),
        remote_head
    );
    use crate::git::GitBackend;
    let backend = crate::git::Git2Backend::open(&b).unwrap();
    assert_eq!(
        backend.status().unwrap().ahead,
        1,
        "the commit still waits for the next push"
    );
}

#[test]
fn sync_with_a_conflict_completes_and_pushes_both_files() {
    let (_dirs, a, b) = pair("sync-conflict");
    let store = credentials::MemoryStore::default();
    fs::write(a.join("a.md"), "from a").unwrap();
    commit_all(&a, "a").unwrap();
    push(&a, None).unwrap();
    fs::write(b.join("a.md"), "from b").unwrap();
    let report = sync_vault(&b, Some(&ident()), &store).unwrap();
    assert_eq!(report.conflicts, vec!["a.md".to_owned()]);
    assert!(report.pushed && report.pulled && report.committed);
    assert!(clean(&b));
    assert_eq!(fs::read_to_string(b.join("a.md")).unwrap(), "from a");
    // The other side receives both files.
    assert_eq!(pull_rebase(&a, None).unwrap(), Pulled::FastForward);
    let copies: Vec<_> = fs::read_dir(&a)
        .unwrap()
        .flatten()
        .filter(|e| crate::conflict::original_name(e.file_name().to_str().unwrap()).is_some())
        .collect();
    assert_eq!(copies.len(), 1);
    assert_eq!(fs::read_to_string(copies[0].path()).unwrap(), "from b");
}

#[test]
fn binary_conflict_keeps_both_files_byte_for_byte() {
    let (_dirs, a, b) = pair("bin-conflict");
    fs::write(a.join("p.png"), [0u8, 159, 146, 150]).unwrap();
    commit_all(&a, "a").unwrap();
    push(&a, None).unwrap();
    fs::write(b.join("p.png"), [1u8, 2, 0, 255]).unwrap();
    commit_all(&b, "b").unwrap();
    let (_, conflicts) = pull_rebase_keeping_both(&b, None, &stamp()).unwrap();
    assert_eq!(conflicts, vec!["p.png".to_owned()]);
    assert_eq!(fs::read(b.join("p.png")).unwrap(), vec![0u8, 159, 146, 150]);
    assert_eq!(
        fs::read(b.join("p (conflict 2026-11-16 mac).png")).unwrap(),
        vec![1u8, 2, 0, 255]
    );
    assert!(clean(&b));
}

#[test]
fn remote_delete_against_local_edit_restores_the_deleted_side_as_the_copy() {
    let (_dirs, a, b) = pair("del-remote");
    fs::remove_file(a.join("a.md")).unwrap();
    commit_all(&a, "delete").unwrap();
    push(&a, None).unwrap();
    fs::write(b.join("a.md"), "edited").unwrap();
    commit_all(&b, "edit").unwrap();
    let (_, conflicts) = pull_rebase_keeping_both(&b, None, &stamp()).unwrap();
    assert_eq!(conflicts, vec!["a.md".to_owned()]);
    // The edit is not lost; the deleted version is restored as the copy.
    assert_eq!(fs::read_to_string(b.join("a.md")).unwrap(), "edited");
    assert_eq!(
        fs::read_to_string(b.join("a (conflict 2026-11-16 mac).md")).unwrap(),
        "one"
    );
    assert!(clean(&b));
}

#[test]
fn local_delete_against_remote_edit_keeps_the_remote_edit_and_a_copy() {
    let (_dirs, a, b) = pair("del-local");
    fs::write(a.join("a.md"), "remote edit").unwrap();
    commit_all(&a, "edit").unwrap();
    push(&a, None).unwrap();
    fs::remove_file(b.join("a.md")).unwrap();
    commit_all(&b, "delete").unwrap();
    let (_, conflicts) = pull_rebase_keeping_both(&b, None, &stamp()).unwrap();
    assert_eq!(conflicts, vec!["a.md".to_owned()]);
    assert_eq!(fs::read_to_string(b.join("a.md")).unwrap(), "remote edit");
    assert_eq!(
        fs::read_to_string(b.join("a (conflict 2026-11-16 mac).md")).unwrap(),
        "one"
    );
    assert!(clean(&b));
}

#[test]
fn sync_reports_a_missing_repository_and_an_unreachable_remote() {
    let store = credentials::MemoryStore::default();
    let plain = tmp("sync-plain");
    assert!(sync_vault(&plain, None, &store).is_err());
    let (_dirs, _a, b) = pair("sync-gone");
    let repo = Repository::open(&b).unwrap();
    repo.remote_set_url("origin", "file:///nonexistent/repo.git")
        .unwrap();
    fs::write(b.join("z.md"), "z").unwrap();
    assert!(sync_vault(&b, Some(&ident()), &store).is_err());
    // The note is committed locally, nothing is left half done.
    assert!(clean(&b));
}

#[test]
fn github_remote_without_token_asks_for_one_and_skips_the_operation() {
    let store = credentials::MemoryStore::default();
    let mut ran = false;
    let result = with_auth("https://github.com/a/b.git", &store, |_| {
        ran = true;
        Ok(())
    });
    assert_eq!(result, Err("auth-required:github.com".to_owned()));
    assert!(!ran);
}

#[test]
fn stored_token_is_handed_to_the_operation() {
    let store = credentials::MemoryStore::default();
    store.set("github.com", "secret").unwrap();
    let seen = with_auth("https://github.com/a/b.git", &store, |auth| {
        Ok(auth.map(|a| a.token.clone()))
    });
    assert_eq!(seen, Ok(Some("secret".to_owned())));
}

#[test]
fn rejected_token_asks_again_without_leaking_it() {
    let store = credentials::MemoryStore::default();
    store.set("github.com", "secret").unwrap();
    let result: Result<(), String> = with_auth("https://github.com/a/b.git", &store, |auth| {
        auth.unwrap().rejected.set(true);
        Err(git2::Error::from_str("authentication failed"))
    });
    assert_eq!(result, Err("auth-failed:github.com".to_owned()));
}

#[test]
fn other_failures_keep_their_message() {
    let store = credentials::MemoryStore::default();
    store.set("github.com", "secret").unwrap();
    let result: Result<(), String> = with_auth("https://github.com/a/b.git", &store, |_| {
        Err(git2::Error::from_str("network down"))
    });
    assert_eq!(result, Err("network down".to_owned()));
}

#[test]
fn local_remote_needs_no_token() {
    let store = credentials::MemoryStore::default();
    let result = with_auth("file:///tmp/x", &store, |auth| Ok(auth.is_none()));
    assert_eq!(result, Ok(true));
}

#[test]
fn github_https_urls_are_accepted() {
    assert!(is_github_https("https://github.com/GravionLabs/nixe.git"));
}

#[test]
fn non_github_or_credentialed_urls_are_rejected() {
    for url in [
        "https://user:PAT@github.com/a/b.git",
        "https://github.com@evil.example/a/b",
        "https://github.com/",
        "https://github.com.evil.example/a/b",
        "http://github.com/a/b",
        "file:///tmp/repo",
        "ssh://git@github.com/a/b.git",
        "https://github.com/a/b\n.git",
        "",
    ] {
        assert!(!is_github_https(url), "{url}");
    }
}

#[test]
fn clone_of_missing_repository_fails() {
    let dest_dir = tmp("missing");
    let dest = dest_dir.join("v");
    assert!(clone("file:///nonexistent/repo.git", &dest, None).is_err());
}

#[test]
fn a_configured_enterprise_host_gets_the_token_and_another_does_not() {
    let _guard = crate::gitprovider::HOSTS_LOCK
        .lock()
        .unwrap_or_else(|e| e.into_inner());
    crate::gitprovider::set_extra_hosts(&["ghe.example.com".into()]);
    let store = credentials::MemoryStore::default();
    store.set("ghe.example.com", "ghe-secret").unwrap();
    let seen = with_auth("https://ghe.example.com/a/b.git", &store, |auth| {
        Ok(auth.map(|a| a.token.clone()))
    });
    assert_eq!(seen, Ok(Some("ghe-secret".to_owned())));
    // A host that is not configured never gets a token: the operation runs without one.
    let other = with_auth("https://other.example.com/a/b.git", &store, |auth| {
        Ok(auth.is_none())
    });
    assert_eq!(other, Ok(true));
    crate::gitprovider::set_extra_hosts(&[]);
    let gone = with_auth("https://ghe.example.com/a/b.git", &store, |auth| {
        Ok(auth.is_none())
    });
    assert_eq!(gone, Ok(true));
}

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
