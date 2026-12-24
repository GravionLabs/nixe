use super::*;

/// A finish commits on the branch, which would end an unfinished merge (#1849).
#[test]
fn a_review_finish_during_an_unfinished_merge_changes_nothing() {
    let (dir, repo) = init("merge-unfinished");
    commit(&dir, &repo, &[("a.md", Some("a\n"))], "init");
    on_branch(&dir, &repo, "claude/x", &[("a.md", Some("b\n"))]);
    let head = repo.head().unwrap().target().unwrap();
    fs::write(repo.path().join("MERGE_HEAD"), format!("{head}\n")).unwrap();
    let tip = repo
        .find_branch("claude/x", BranchType::Local)
        .unwrap()
        .get()
        .target()
        .unwrap()
        .to_string();

    let error = review_finish(
        &dir,
        "claude/x",
        &tip,
        &[],
        true,
        None,
        &MemoryStore::default(),
    )
    .unwrap_err();

    assert_eq!(error, crate::git::UNFINISHED_MERGE);
    assert_eq!(repo.head().unwrap().target().unwrap(), head);
    assert!(repo.find_branch("claude/x", BranchType::Local).is_ok());
}
