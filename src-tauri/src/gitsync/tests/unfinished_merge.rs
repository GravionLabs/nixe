//! A sync while a merge, cherry-pick or revert of the terminal is unfinished (#1849): it is
//! refused and changes nothing.

use super::*;
use crate::git::{Git2Backend, GitBackend};
use git2::{BranchType, Oid, RepositoryState};

/// `b` with `main` and the branch `other`, which changed the same line of `a.md`.
fn diverged_branches(name: &str) -> (Vec<TestDir>, std::path::PathBuf, Oid) {
    let (dirs, _a, b) = pair(name);
    let repo = Repository::open(&b).unwrap();
    let base = repo.head().unwrap().peel_to_commit().unwrap();
    repo.branch("other", &base, false).unwrap();
    repo.set_head("refs/heads/other").unwrap();
    fs::write(b.join("a.md"), "theirs").unwrap();
    commit_all(&b, "theirs").unwrap();
    let theirs = repo.head().unwrap().target().unwrap();
    repo.set_head("refs/heads/main").unwrap();
    repo.checkout_head(Some(git2::build::CheckoutBuilder::new().force()))
        .unwrap();
    fs::write(b.join("a.md"), "ours").unwrap();
    commit_all(&b, "ours").unwrap();
    assert!(repo.find_branch("other", BranchType::Local).is_ok());
    (dirs, b, theirs)
}

fn merge(b: &Path, theirs: Oid) {
    let repo = Repository::open(b).unwrap();
    let their = repo.find_annotated_commit(theirs).unwrap();
    repo.merge(&[&their], None, None).unwrap();
    assert_eq!(repo.state(), RepositoryState::Merge);
    assert!(repo.index().unwrap().has_conflicts());
}

/// Everything a refused sync must leave as it is.
#[derive(Debug, PartialEq)]
struct State {
    state: RepositoryState,
    head: Oid,
    index: Vec<(Vec<u8>, Oid, u16)>,
    files: Vec<(String, String)>,
    remote: Oid,
}

fn state(dirs: &[TestDir], b: &Path) -> State {
    let repo = Repository::open(b).unwrap();
    let mut files: Vec<(String, String)> = fs::read_dir(b)
        .unwrap()
        .map(|entry| entry.unwrap().path())
        .filter(|path| path.is_file())
        .map(|path| {
            let text = fs::read_to_string(&path).unwrap();
            (path.file_name().unwrap().to_string_lossy().into(), text)
        })
        .collect();
    files.sort();
    let head = repo.head().unwrap().target().unwrap();
    State {
        state: repo.state(),
        head,
        index: repo
            .index()
            .unwrap()
            .iter()
            .map(|e| (e.path, e.id, e.flags >> 12 & 3))
            .collect(),
        files,
        remote: Repository::open(&dirs[0])
            .unwrap()
            .refname_to_id("refs/heads/main")
            .unwrap(),
    }
}

fn assert_refused(dirs: &[TestDir], b: &Path) {
    let before = state(dirs, b);
    let error = sync_vault(b, Some(&ident()), &credentials::MemoryStore::default()).unwrap_err();
    assert_eq!(error.code, ErrorCode::UnfinishedMerge, "{error}");
    assert_eq!(state(dirs, b), before);
}

#[test]
fn a_sync_during_an_unfinished_merge_changes_nothing() {
    let (dirs, b, theirs) = diverged_branches("merge");
    merge(&b, theirs);
    assert_refused(&dirs, &b);
}

#[test]
fn a_sync_during_an_unfinished_merge_with_another_change_changes_nothing() {
    let (dirs, b, theirs) = diverged_branches("merge-change");
    merge(&b, theirs);
    fs::write(b.join("z.md"), "another").unwrap();
    assert_refused(&dirs, &b);
}

/// The conflicts are resolved and staged, only the commit of the merge is missing.
#[test]
fn a_sync_before_the_commit_of_a_resolved_merge_changes_nothing() {
    let (dirs, b, theirs) = diverged_branches("merge-resolved");
    merge(&b, theirs);
    fs::write(b.join("a.md"), "both").unwrap();
    let repo = Repository::open(&b).unwrap();
    let mut index = repo.index().unwrap();
    index.add_path(Path::new("a.md")).unwrap();
    index.write().unwrap();
    assert_refused(&dirs, &b);
}

#[test]
fn a_sync_during_an_unfinished_cherry_pick_changes_nothing() {
    let (dirs, b, theirs) = diverged_branches("cherry-pick");
    let repo = Repository::open(&b).unwrap();
    repo.cherrypick(&repo.find_commit(theirs).unwrap(), None)
        .unwrap();
    assert_eq!(repo.state(), RepositoryState::CherryPick);
    assert_refused(&dirs, &b);
}

#[test]
fn a_sync_during_an_unfinished_revert_changes_nothing() {
    let (dirs, b, theirs) = diverged_branches("revert");
    let repo = Repository::open(&b).unwrap();
    repo.revert(&repo.find_commit(theirs).unwrap(), None)
        .unwrap();
    assert_eq!(repo.state(), RepositoryState::Revert);
    assert_refused(&dirs, &b);
}

/// `git commit` after a conflict in a range leaves the steps that are still to do.
#[test]
fn a_sync_between_two_steps_of_a_cherry_pick_sequence_changes_nothing() {
    let (dirs, b, theirs) = diverged_branches("sequence");
    let sequencer = b.join(".git/sequencer");
    fs::create_dir(&sequencer).unwrap();
    fs::write(sequencer.join("todo"), format!("pick {theirs} theirs\n")).unwrap();
    assert_refused(&dirs, &b);
}

#[test]
fn no_commit_is_made_during_an_unfinished_merge() {
    use crate::git;
    let (dirs, b, theirs) = diverged_branches("commits");
    git::commit_operation(&b, "rename", "rename: x -> y", Some(&ident())).unwrap();
    fs::write(b.join("o.md"), "operation").unwrap();
    let operation = git::commit_operation(&b, "rename", "rename: a -> o", Some(&ident()))
        .unwrap()
        .unwrap();
    merge(&b, theirs);
    fs::write(b.join("z.md"), "another").unwrap();
    let before = state(&dirs, &b);
    let ident = ident();
    let id = Some(&ident);
    let z = ["z.md".to_owned()];
    let errors = [
        git::vault_commit(&b, None, id).map(drop),
        git::vault_commit_paths(&b, &z, None, id).map(drop),
        git::checkpoint(&b, "rename", id).map(drop),
        git::discard_note(&b, "a.md", id).map(drop),
        git::restore_note(&b, "a.md", "a.md", &theirs.to_string(), id).map(drop),
        git::undo_operation(&b, Some(&operation.id), id).map(drop),
    ];
    for (at, result) in errors.into_iter().enumerate() {
        let error = result.unwrap_err();
        assert_eq!(
            error.code,
            ErrorCode::UnfinishedMerge,
            "writer {at}: {error}"
        );
        assert_eq!(state(&dirs, &b), before, "writer {at}");
    }
    // The finished merge is committed as usual again.
    Repository::open(&b).unwrap().cleanup_state().unwrap();
    assert!(Git2Backend::open(&b).unwrap().commit(None, id).is_ok());
}
