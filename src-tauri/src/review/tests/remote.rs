//! Finishing a review deletes the branch on the remote too.

use super::*;

#[test]
fn finishing_deletes_the_branch_on_the_remote_too() {
    let bare = temp("remote-bare");
    Repository::init_bare(&bare).unwrap();
    let (dir, repo) = init("remote");
    repo.remote("origin", &format!("file://{}", bare.display()))
        .unwrap();
    commit(&dir, &repo, &[("a.md", Some(BASE))], "init");
    on_branch(&dir, &repo, "claude/x", &[("a.md", Some(THEIRS))]);
    repo.find_remote("origin")
        .unwrap()
        .push(&["refs/heads/claude/x:refs/heads/claude/x"], None)
        .unwrap();
    repo.reference(
        "refs/remotes/origin/claude/x",
        repo.refname_to_id("refs/heads/claude/x").unwrap(),
        true,
        "t",
    )
    .unwrap();
    let out = finish(
        &dir,
        &repo,
        &[note("a.md", vec![accept(0), accept(1)])],
        true,
    )
    .unwrap();
    assert_eq!(out.warning, None);
    assert!(out.branch_deleted);
    let remote = Repository::open_bare(&bare).unwrap();
    assert!(remote.find_reference("refs/heads/claude/x").is_err());
    assert!(repo.find_reference("refs/remotes/origin/claude/x").is_err());
    assert!(repo.find_branch("claude/x", BranchType::Local).is_err());
}

#[test]
fn a_branch_delete_the_remote_refuses_keeps_the_branch_and_its_tracking_ref() {
    let bare = temp("refused-bare");
    Repository::init_bare(&bare).unwrap();
    let (dir, repo) = init("refused");
    repo.remote("origin", &format!("file://{}", bare.display()))
        .unwrap();
    commit(&dir, &repo, &[("a.md", Some(BASE))], "init");
    on_branch(&dir, &repo, "claude/x", &[("a.md", Some(THEIRS))]);
    repo.find_remote("origin")
        .unwrap()
        .push(&["refs/heads/claude/x:refs/heads/claude/x"], None)
        .unwrap();
    let tip = repo.refname_to_id("refs/heads/claude/x").unwrap();
    repo.reference("refs/remotes/origin/claude/x", tip, true, "t")
        .unwrap();
    // A lock file makes the remote refuse the delete of this ref.
    fs::write(bare.join("refs/heads/claude/x.lock"), "").unwrap();

    let refused = push_delete(&repo, "origin", "claude/x", &MemoryStore::default()).unwrap_err();
    assert_eq!(
        crate::command_error::CommandError::classify(&refused).code,
        crate::command_error::ErrorCode::PushRejected,
        "{refused}"
    );

    let out = finish(
        &dir,
        &repo,
        &[note("a.md", vec![accept(0), accept(1)])],
        true,
    )
    .unwrap();
    let warning = out.warning.unwrap();
    assert!(
        warning.contains("push-rejected:refs/heads/claude/x:"),
        "{warning}"
    );
    let remote = Repository::open_bare(&bare).unwrap();
    assert_eq!(remote.refname_to_id("refs/heads/claude/x").unwrap(), tip);
    assert_eq!(
        repo.refname_to_id("refs/remotes/origin/claude/x").unwrap(),
        tip
    );
}

#[test]
fn an_unreachable_remote_is_a_warning_not_a_failure() {
    let (dir, repo) = init("remote-gone");
    repo.remote("origin", "file:///nonexistent/nixe-remote")
        .unwrap();
    commit(&dir, &repo, &[("a.md", Some(BASE))], "init");
    on_branch(&dir, &repo, "claude/x", &[("a.md", Some(THEIRS))]);
    repo.reference(
        "refs/remotes/origin/claude/x",
        repo.refname_to_id("refs/heads/claude/x").unwrap(),
        true,
        "t",
    )
    .unwrap();
    let out = finish(
        &dir,
        &repo,
        &[note("a.md", vec![accept(0), accept(1)])],
        true,
    )
    .unwrap();
    assert!(out.commit.is_some());
    assert!(out.warning.is_some());
}
