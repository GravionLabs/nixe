//! Notes that are saved while an Undo runs (#1838), and the Undo that fails.

use super::*;

/// A vault with many notes after the rename `a.md` -> `b.md`, which changed the link in
/// `links.md`.
fn renamed_in_a_large_vault(name: &str) -> (crate::test_dir::TestDir, Git2Backend) {
    let (dir, backend) = repo_with_commit(name);
    // The tests compare the bytes of the work tree: not the machine's line ends.
    let mut config = backend.repo.config().unwrap();
    config.set_str("core.autocrlf", "false").unwrap();
    for n in 0..1000 {
        fs::write(dir.join(format!("note-{n}.md")), format!("note {n}")).unwrap();
    }
    fs::write(dir.join("links.md"), "[[a]]\n\n\n\nend\n").unwrap();
    backend.commit(Some("notes"), None).unwrap();
    fs::rename(dir.join("a.md"), dir.join("b.md")).unwrap();
    fs::write(dir.join("links.md"), "[[b]]\n\n\n\nend\n").unwrap();
    commit_operation(&dir, "rename", "rename: a -> b", None).unwrap();
    (dir, backend)
}

fn head_of(backend: &Git2Backend) -> git2::Oid {
    backend.repo.head().unwrap().target().unwrap()
}

/// Undoes the last operation of `dir` while another thread saves the text of `save(n)` before
/// the n-th checkout.
fn undo_with_saves(
    dir: &Path,
    save: impl Fn(u32) -> Option<(&'static str, String)> + 'static,
) -> Result<Operation, crate::command_error::CommandError> {
    let root = dir.to_path_buf();
    let mut checkout = 0;
    probe::with(
        move || {
            checkout += 1;
            if let Some((name, text)) = save(checkout) {
                let file = root.join(name);
                std::thread::spawn(move || fs::write(file, text).unwrap())
                    .join()
                    .unwrap();
            }
        },
        || undo_operation(dir, None, None),
    )
}

#[test]
fn a_note_saved_during_the_undo_of_a_rename_keeps_its_text() {
    let (dir, _backend) = renamed_in_a_large_vault("undo-save-other");
    undo_with_saves(&dir, |_| Some(("note-7.md", "typed".to_owned()))).unwrap();
    assert_eq!(fs::read_to_string(dir.join("note-7.md")).unwrap(), "typed");
    assert_eq!(fs::read_to_string(dir.join("a.md")).unwrap(), "a");
    assert!(!dir.join("b.md").exists());
    assert_eq!(
        changes_of(&dir),
        vec![("note-7.md".to_owned(), ChangeKind::Modified)]
    );
}

#[test]
fn a_save_to_a_note_of_the_undone_operation_is_kept_by_undoing_again() {
    let (dir, _backend) = renamed_in_a_large_vault("undo-save-touched");
    undo_with_saves(&dir, |n| {
        (n == 1).then(|| ("links.md", "[[b]]\n\n\n\ntyped\n".to_owned()))
    })
    .unwrap();
    assert_eq!(
        fs::read_to_string(dir.join("links.md")).unwrap(),
        "[[a]]\n\n\n\ntyped\n"
    );
    assert_eq!(fs::read_to_string(dir.join("a.md")).unwrap(), "a");
    assert!(changes_of(&dir).is_empty());
}

#[test]
fn an_undo_that_a_save_makes_conflict_fails_and_leaves_head_and_the_vault() {
    let (dir, backend) = renamed_in_a_large_vault("undo-save-conflict");
    // Open before the Undo: its checkpoint commits it, the failure takes that back.
    fs::write(dir.join("note-1.md"), "open").unwrap();
    let before = head_of(&backend);
    let err = undo_with_saves(&dir, |_| Some(("a.md", "a new note".to_owned()))).unwrap_err();
    assert!(err.detail.contains("conflict"), "{err}");
    assert_eq!(head_of(&backend), before);
    assert_eq!(fs::read_to_string(dir.join("a.md")).unwrap(), "a new note");
    assert_eq!(fs::read_to_string(dir.join("b.md")).unwrap(), "a");
    assert_eq!(fs::read_to_string(dir.join("note-1.md")).unwrap(), "open");
    let mut changes = changes_of(&dir);
    changes.sort_by(|x, y| x.0.cmp(&y.0));
    assert_eq!(
        changes,
        vec![
            ("a.md".to_owned(), ChangeKind::Added),
            ("note-1.md".to_owned(), ChangeKind::Modified)
        ]
    );
    // Nothing of the checkpoint stays staged.
    let repo = git2::Repository::open(&dir).unwrap();
    let head = repo.head().unwrap().peel_to_tree().unwrap();
    let staged = repo.diff_tree_to_index(Some(&head), None, None).unwrap();
    assert_eq!(staged.deltas().count(), 0);
}

#[test]
fn an_undo_gives_up_when_a_note_of_the_operation_keeps_changing() {
    let (dir, backend) = renamed_in_a_large_vault("undo-save-forever");
    let before = head_of(&backend);
    let err = undo_with_saves(&dir, |n| {
        Some(("links.md", format!("[[b]]\n\n\n\ntyped {n}\n")))
    })
    .unwrap_err();
    assert!(err.detail.contains("kept changing"), "{err}");
    assert_eq!(head_of(&backend), before);
    assert_eq!(
        fs::read_to_string(dir.join("links.md")).unwrap(),
        format!("[[b]]\n\n\n\ntyped {UNDO_ATTEMPTS}\n")
    );
    assert!(!dir.join("a.md").exists());
    assert_eq!(
        changes_of(&dir),
        vec![("links.md".to_owned(), ChangeKind::Modified)]
    );
    assert_eq!(last_operation(&dir).unwrap().unwrap().kind, "rename");
}

/// Commits `name` with `text` as the Git CLI does: not through the app.
fn commit_outside(root: &Path, name: &str, text: &str) {
    fs::write(root.join(name), text).unwrap();
    let repo = git2::Repository::open(root).unwrap();
    let mut index = repo.index().unwrap();
    index.add_path(Path::new(name)).unwrap();
    index.write().unwrap();
    let tree = repo.find_tree(index.write_tree().unwrap()).unwrap();
    let head = repo.head().unwrap().peel_to_commit().unwrap();
    let sig = repo.signature().unwrap();
    repo.commit(Some("HEAD"), &sig, &sig, "outside", &tree, &[&head])
        .unwrap();
}

/// Whether the history of HEAD holds the commit of `commit_outside`.
fn has_the_outside_commit(backend: &Git2Backend) -> bool {
    let mut walk = backend.repo.revwalk().unwrap();
    walk.push_head().unwrap();
    walk.any(|id| {
        let commit = backend.repo.find_commit(id.unwrap()).unwrap();
        commit.message().unwrap() == "outside"
    })
}

#[test]
fn a_commit_made_outside_the_app_before_the_checkout_is_kept_by_undoing_again() {
    let (dir, backend) = renamed_in_a_large_vault("undo-outside-commit");
    let root = dir.to_path_buf();
    let mut checkout = 0;
    probe::with(
        move || {
            checkout += 1;
            if checkout == 1 {
                commit_outside(&root, "note-5.md", "committed");
            }
        },
        || undo_operation(&dir, None, None),
    )
    .unwrap();
    assert!(has_the_outside_commit(&backend));
    assert_eq!(
        fs::read_to_string(dir.join("note-5.md")).unwrap(),
        "committed"
    );
    assert_eq!(fs::read_to_string(dir.join("a.md")).unwrap(), "a");
    assert!(changes_of(&dir).is_empty());
}

#[test]
fn a_failed_undo_keeps_a_commit_made_outside_the_app_below_its_checkpoints() {
    let (dir, backend) = renamed_in_a_large_vault("undo-outside-then-fail");
    let root = dir.to_path_buf();
    let mut checkout = 0;
    let err = probe::with(
        move || {
            checkout += 1;
            if checkout == 1 {
                commit_outside(&root, "note-5.md", "committed");
            }
            let text = format!("[[b]]\n\n\n\ntyped {checkout}\n");
            fs::write(root.join("links.md"), text).unwrap();
        },
        || undo_operation(&dir, None, None),
    )
    .unwrap_err();
    assert!(err.detail.contains("kept changing"), "{err}");
    assert!(has_the_outside_commit(&backend));
    assert_eq!(
        fs::read_to_string(dir.join("note-5.md")).unwrap(),
        "committed"
    );
    // The checkpoints above it stay too; only the last save is open.
    assert_eq!(
        changes_of(&dir),
        vec![("links.md".to_owned(), ChangeKind::Modified)]
    );
}

#[test]
fn an_undo_whose_branch_cannot_move_leaves_head_and_the_working_tree() {
    let (dir, backend) = renamed_in_a_large_vault("undo-locked-ref");
    let before = head_of(&backend);
    let branch = backend.repo.head().unwrap().name().unwrap().to_owned();
    fs::write(dir.join(".git").join(format!("{branch}.lock")), "").unwrap();
    assert!(undo_operation(&dir, None, None).is_err());
    assert_eq!(head_of(&backend), before);
    assert_eq!(fs::read_to_string(dir.join("b.md")).unwrap(), "a");
    assert!(!dir.join("a.md").exists());
    assert_eq!(
        fs::read_to_string(dir.join("links.md")).unwrap(),
        "[[b]]\n\n\n\nend\n"
    );
    assert!(changes_of(&dir).is_empty());
}
