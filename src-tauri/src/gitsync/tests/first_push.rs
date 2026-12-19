//! The first sync of a vault made by `git::init_vault`: no upstream yet, the remote empty or
//! with other history (#1587).

use super::*;

/// Bare "remote" without any commit, as a new repository on a Git host starts.
fn empty_remote(name: &str) -> (TestDir, String) {
    let bare = tmp(&format!("{name}-bare"));
    let mut opts = git2::RepositoryInitOptions::new();
    opts.bare(true).initial_head("main");
    Repository::init_opts(&bare, &opts).unwrap();
    let url = format!("file://{}", bare.display());
    (bare, url)
}

/// A vault made by `git::init_vault` with `url` as its remote; one note `b.md`.
fn new_vault(name: &str, url: &str) -> TestDir {
    let dir = tmp(name);
    fs::write(dir.join("b.md"), "b").unwrap();
    crate::git::init_vault(&dir, Some(url), Some(&ident())).unwrap();
    dir
}

fn remote_main(bare: &Path) -> git2::Oid {
    Repository::open(bare)
        .unwrap()
        .refname_to_id("refs/heads/main")
        .unwrap()
}

fn local_head(dir: &Path) -> git2::Oid {
    Repository::open(dir)
        .unwrap()
        .refname_to_id("HEAD")
        .unwrap()
}

fn upstream_of_main(dir: &Path) -> Option<String> {
    let repo = Repository::open(dir).unwrap();
    let branch = repo.find_branch("main", git2::BranchType::Local).unwrap();
    branch
        .upstream()
        .ok()
        .and_then(|u| u.name().ok().flatten().map(str::to_owned))
}

#[test]
fn the_first_sync_of_a_new_vault_with_an_empty_remote_does_not_fail() {
    let (_bare, url) = empty_remote("first-empty");
    let vault = new_vault("first-empty-vault", &url);
    let store = credentials::MemoryStore::default();
    let result = sync_vault(&vault, Some(&ident()), &store);
    assert!(result.is_ok(), "{result:?}");
}

#[test]
fn the_first_sync_pushes_the_branch_sets_the_upstream_and_later_syncs_push() {
    let (bare, url) = empty_remote("first-push");
    let vault = new_vault("first-push-vault", &url);
    let store = credentials::MemoryStore::default();

    let report = sync_vault(&vault, Some(&ident()), &store).unwrap();

    assert_eq!(
        report,
        SyncReport {
            pushed: true,
            ..SyncReport::default()
        }
    );
    assert_eq!(remote_main(&bare), local_head(&vault));
    assert_eq!(upstream_of_main(&vault).as_deref(), Some("origin/main"));

    // A later local change is pushed by the next sync.
    fs::write(vault.join("c.md"), "c").unwrap();
    let report = sync_vault(&vault, Some(&ident()), &store).unwrap();
    assert!(report.committed && report.pushed && !report.pulled);
    assert_eq!(remote_main(&bare), local_head(&vault));
    // Nothing new: nothing is pushed.
    assert_eq!(
        sync_vault(&vault, Some(&ident()), &store).unwrap(),
        SyncReport::default()
    );
}

#[test]
fn the_first_sync_onto_a_remote_with_the_branch_rebases_then_pushes() {
    let (bare, url) = remote("first-diverged");
    let remote_before = remote_main(&bare);
    let vault = new_vault("first-diverged-vault", &url);
    let store = credentials::MemoryStore::default();

    let report = sync_vault(&vault, Some(&ident()), &store).unwrap();

    assert!(report.pulled && report.pushed && !report.committed);
    assert!(report.conflicts.is_empty());
    let repo = Repository::open(&*vault).unwrap();
    let head = repo.head().unwrap().peel_to_commit().unwrap();
    assert_eq!(head.parent_id(0).unwrap(), remote_before);
    assert_eq!(remote_main(&bare), head.id());
    assert!(vault.join("a.md").exists() && vault.join("b.md").exists());
    assert!(clean(&vault));
    assert_eq!(upstream_of_main(&vault).as_deref(), Some("origin/main"));
}
