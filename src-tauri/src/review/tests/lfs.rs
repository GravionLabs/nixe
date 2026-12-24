//! A review finish in a vault that uses Git LFS (#1854).

use super::*;

#[test]
fn an_accepted_note_of_git_lfs_is_written_but_not_committed() {
    let (dir, repo) = init("lfs");
    fs::write(dir.join(".gitattributes"), "a.md filter=lfs\n").unwrap();
    commit(
        &dir,
        &repo,
        &[("a.md", Some(BASE)), ("b.md", Some(BASE))],
        "base",
    );
    on_branch(
        &dir,
        &repo,
        "claude/x",
        &[("a.md", Some(THEIRS)), ("b.md", Some(THEIRS))],
    );

    let both = |path| note(path, vec![accept(0), accept(1)]);
    finish(&dir, &repo, &[both("a.md"), both("b.md")], false).unwrap();

    let tree = repo.head().unwrap().peel_to_tree().unwrap();
    let text = |path: &str| {
        let entry = tree.get_path(Path::new(path)).unwrap();
        repo.find_blob(entry.id()).unwrap().content().to_vec()
    };
    assert_eq!(text("a.md"), BASE.as_bytes());
    assert_eq!(text("b.md"), THEIRS.as_bytes());
    assert_eq!(fs::read_to_string(dir.join("a.md")).unwrap(), THEIRS);
}
