//! A finish changes its notes all or none (#1593).

use super::*;

/// The names of the temp files of a write that are left in `dir`.
fn leftovers(dir: &Path) -> Vec<String> {
    fs::read_dir(dir)
        .unwrap()
        .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
        .filter(|n| n.ends_with(".nixe-tmp"))
        .collect()
}

#[test]
fn a_finish_whose_second_write_fails_leaves_the_first_note_unchanged() {
    let (dir, repo) = init("atomic-write");
    commit(&dir, &repo, &[("a.md", Some(BASE))], "init");
    fs::create_dir_all(dir.join("x")).unwrap();
    on_branch(
        &dir,
        &repo,
        "claude/x",
        &[("a.md", Some(THEIRS)), ("x/n.md", Some("new\n"))],
    );
    let _ = fs::remove_dir_all(dir.join("x"));
    // The folder of the second note is a file in the vault: it cannot be written.
    fs::write(dir.join("x"), "a file\n").unwrap();
    let head = repo.head().unwrap().target().unwrap();
    let decisions = [
        note("a.md", vec![accept(0), accept(1)]),
        NoteDecision {
            accepted: true,
            ..note("x/n.md", vec![accept(0)])
        },
    ];
    let err = finish(&dir, &repo, &decisions, false).unwrap_err();
    assert!(err.contains("no note was changed"), "{err}");
    assert_eq!(fs::read_to_string(dir.join("a.md")).unwrap(), BASE);
    assert_eq!(fs::read_to_string(dir.join("x")).unwrap(), "a file\n");
    assert_eq!(repo.head().unwrap().target().unwrap(), head);
    assert!(leftovers(&dir).is_empty());
}

#[cfg(unix)]
#[test]
fn a_finish_that_fails_after_replacing_a_note_puts_it_back() {
    use std::os::unix::fs::PermissionsExt;
    let (dir, repo) = init("atomic-rollback");
    fs::create_dir_all(dir.join("ro")).unwrap();
    commit(
        &dir,
        &repo,
        &[("a.md", Some(BASE)), ("ro/d.md", Some("keep\n"))],
        "init",
    );
    on_branch(
        &dir,
        &repo,
        "claude/x",
        &[("a.md", Some(THEIRS)), ("ro/d.md", None)],
    );
    // The note in a read-only folder cannot be deleted; `a.md` is replaced before that.
    fs::set_permissions(dir.join("ro"), fs::Permissions::from_mode(0o555)).unwrap();
    if fs::write(dir.join("ro").join("probe"), "").is_ok() {
        // Root ignores the permission: nothing to provoke.
        return;
    }
    let head = repo.head().unwrap().target().unwrap();
    let decisions = [
        note("a.md", vec![accept(0), accept(1)]),
        note("ro/d.md", vec![accept(0)]),
    ];
    let result = finish(&dir, &repo, &decisions, false);
    fs::set_permissions(dir.join("ro"), fs::Permissions::from_mode(0o755)).unwrap();
    assert!(result.unwrap_err().contains("no note was changed"));
    assert_eq!(fs::read_to_string(dir.join("a.md")).unwrap(), BASE);
    assert_eq!(fs::read_to_string(dir.join("ro/d.md")).unwrap(), "keep\n");
    assert_eq!(repo.head().unwrap().target().unwrap(), head);
    assert!(leftovers(&dir).is_empty());
}

#[test]
fn a_finish_whose_commit_fails_puts_every_note_back() {
    let (dir, repo) = init("atomic-commit");
    commit(&dir, &repo, &[("a.md", Some(BASE))], "init");
    fs::create_dir_all(dir.join("new")).unwrap();
    on_branch(
        &dir,
        &repo,
        "claude/x",
        &[("a.md", Some(THEIRS)), ("new/c.md", Some("c\n"))],
    );
    let _ = fs::remove_dir_all(dir.join("new"));
    // A lock on the working branch makes the commit fail.
    let work = repo.head().unwrap().name().unwrap().to_owned();
    let lock = repo.path().join(format!("{work}.lock"));
    fs::write(&lock, "").unwrap();
    let head = repo.head().unwrap().target().unwrap();
    let decisions = [
        note("a.md", vec![accept(0), accept(1)]),
        NoteDecision {
            accepted: true,
            ..note("new/c.md", vec![accept(0)])
        },
    ];
    let result = finish(&dir, &repo, &decisions, false);
    fs::remove_file(&lock).unwrap();
    assert!(result.unwrap_err().contains("no note was changed"));
    assert_eq!(fs::read_to_string(dir.join("a.md")).unwrap(), BASE);
    assert!(!dir.join("new").exists());
    assert_eq!(repo.head().unwrap().target().unwrap(), head);
    assert!(leftovers(&dir).is_empty());
    // The index still matches HEAD: nothing of the rolled back notes is staged.
    let mut index = repo.index().unwrap();
    index.read(true).unwrap();
    assert!(index.get_path(Path::new("new/c.md"), 0).is_none());
}
