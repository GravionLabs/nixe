use super::*;
use crate::git::test_support::{commit_file, repo_with_commit, temp};
use crate::git::*;
use std::fs;
use std::path::Path;

fn changes_of(dir: &Path) -> Vec<(String, ChangeKind)> {
    vault_status(dir)
        .unwrap()
        .unwrap()
        .changes
        .into_iter()
        .map(|c| (c.path, c.kind))
        .collect()
}

#[test]
fn an_operation_of_paths_commits_only_them_and_undo_takes_it_back() {
    let (dir, backend) = repo_with_commit("op-paths");
    fs::write(dir.join("b.md"), "b").unwrap();
    backend.commit(Some("add b"), None).unwrap();
    fs::write(dir.join("a.md"), "a2").unwrap();
    fs::write(dir.join("b.md"), "b2").unwrap();
    commit_operation_paths(&dir, "tags", "tags: x -> y", &["a.md".to_owned()], None).unwrap();
    let op = last_operation(&dir).unwrap().unwrap();
    assert_eq!(
        (op.kind.as_str(), op.message.as_str()),
        ("tags", "tags: x -> y")
    );
    // `b.md` stays open.
    assert_eq!(changes_of(&dir).len(), 1);
    undo_operation(&dir, None).unwrap();
    assert_eq!(fs::read_to_string(dir.join("a.md")).unwrap(), "a");
    let _ = fs::remove_dir_all(dir);
}

#[test]
fn an_undo_without_an_operation_id_still_matches_its_operation_by_the_commit_id() {
    let (dir, backend) = repo_with_commit("op-legacy");
    fs::write(dir.join("a.md"), "renamed").unwrap();
    backend
        .commit(Some("rename: a -> b\n\nNixe-Operation: rename\n"), None)
        .unwrap();
    let op = last_operation(&dir).unwrap().unwrap();
    fs::write(dir.join("a.md"), "a").unwrap();
    backend
        .commit(Some(&format!("undo: x\n\nNixe-Undo: {}\n", op.id)), None)
        .unwrap();
    assert_eq!(last_operation(&dir).unwrap(), None);
    let _ = fs::remove_dir_all(dir);
}

#[test]
fn an_undo_matches_its_operation_by_the_operation_id_when_the_commit_id_changed() {
    let (dir, backend) = repo_with_commit("op-id");
    fs::write(dir.join("a.md"), "older").unwrap();
    backend
        .commit(
            Some("older\n\nNixe-Operation: rename\nNixe-Operation-Id: 0000000000000001\n"),
            None,
        )
        .unwrap();
    fs::write(dir.join("a.md"), "newer").unwrap();
    backend
        .commit(
            Some("newer\n\nNixe-Operation: rename\nNixe-Operation-Id: 0000000000000002\n"),
            None,
        )
        .unwrap();
    // The undo names a commit id that no longer exists (as after a rebase).
    fs::write(dir.join("a.md"), "older").unwrap();
    backend
        .commit(
            Some(
                "undo: newer\n\nNixe-Undo: 1111111111111111111111111111111111111111\n\
                 Nixe-Operation-Id: 0000000000000002\n",
            ),
            None,
        )
        .unwrap();
    let op = last_operation(&dir).unwrap().unwrap();
    assert_eq!(op.message, "older");
    let _ = fs::remove_dir_all(dir);
}

#[test]
fn two_operations_get_different_operation_ids_and_the_undo_repeats_its_id() {
    let (dir, _backend) = repo_with_commit("op-ids");
    let repo = git2::Repository::open(&dir).unwrap();
    let head_message = || {
        repo.head()
            .unwrap()
            .peel_to_commit()
            .unwrap()
            .message()
            .unwrap()
            .to_owned()
    };
    fs::write(dir.join("a.md"), "a2").unwrap();
    commit_operation(&dir, "rename", "first", None).unwrap();
    let first = head_message();
    fs::write(dir.join("a.md"), "a3").unwrap();
    commit_operation(&dir, "rename", "second", None).unwrap();
    let second = head_message();
    let (first_id, second_id) = (
        trailer(&first, OPERATION_ID_TRAILER).unwrap(),
        trailer(&second, OPERATION_ID_TRAILER).unwrap(),
    );
    assert_eq!(second_id.len(), 16);
    assert_ne!(first_id, second_id);
    undo_operation(&dir, None).unwrap();
    assert_eq!(
        trailer(&head_message(), OPERATION_ID_TRAILER),
        Some(second_id)
    );
    let _ = fs::remove_dir_all(dir);
}

#[test]
fn restore_writes_an_older_version_keeps_the_current_one_and_undo_brings_it_back() {
    let (dir, backend) = repo_with_commit("restore-ver");
    let old = backend.repo.head().unwrap().peel_to_commit().unwrap().id();
    fs::write(dir.join("a.md"), "second").unwrap();
    backend.commit(Some("second"), None).unwrap();
    fs::write(dir.join("a.md"), "third, unsaved").unwrap();
    let op = restore_note(&dir, "a.md", "a.md", &old.to_string(), None).unwrap();
    assert_eq!(op.kind, "restore");
    assert_eq!(fs::read_to_string(dir.join("a.md")).unwrap(), "a");
    assert!(changes_of(&dir).is_empty());
    // The unsaved state was committed before, so it is in the history.
    let history = note_history(&dir, "a.md", 0, 10).unwrap();
    assert_eq!(history.len(), 4);
    undo_operation(&dir, None).unwrap();
    assert_eq!(
        fs::read_to_string(dir.join("a.md")).unwrap(),
        "third, unsaved"
    );
    let _ = fs::remove_dir_all(dir);
}

#[test]
fn restore_refuses_a_bad_path_a_missing_version_and_the_same_content() {
    let (dir, backend) = repo_with_commit("restore-bad");
    let head = backend
        .repo
        .head()
        .unwrap()
        .peel_to_commit()
        .unwrap()
        .id()
        .to_string();
    assert!(restore_note(&dir, "../x.md", "a.md", &head, None).is_err());
    assert!(restore_note(&dir, "a.md", "nope.md", &head, None).is_err());
    assert!(restore_note(&dir, "a.md", "a.md", "deadbeef", None).is_err());
    assert!(restore_note(&dir, "a.md", "a.md", &head, None)
        .unwrap_err()
        .detail
        .contains("already"));
    let _ = fs::remove_dir_all(dir);
}

#[test]
fn discard_gives_a_changed_note_its_saved_version_and_undo_brings_the_edit_back() {
    let (dir, _backend) = repo_with_commit("discard-mod");
    fs::write(dir.join("a.md"), "edited").unwrap();
    let op = discard_note(&dir, "a.md", None).unwrap();
    assert_eq!(op.kind, "discard");
    assert_eq!(fs::read_to_string(dir.join("a.md")).unwrap(), "a");
    assert!(changes_of(&dir).is_empty());
    undo_operation(&dir, None).unwrap();
    assert_eq!(fs::read_to_string(dir.join("a.md")).unwrap(), "edited");
    let _ = fs::remove_dir_all(dir);
}

#[test]
fn discard_removes_a_new_note_and_its_empty_folder_and_undo_restores_it() {
    let (dir, _backend) = repo_with_commit("discard-new");
    fs::create_dir_all(dir.join("sub/deep")).unwrap();
    fs::write(dir.join("sub/deep/n.md"), "new").unwrap();
    fs::write(dir.join("other.md"), "keep").unwrap();
    discard_note(&dir, "sub/deep/n.md", None).unwrap();
    assert!(!dir.join("sub").exists());
    // The other open change stays.
    assert_eq!(fs::read_to_string(dir.join("other.md")).unwrap(), "keep");
    assert_eq!(
        changes_of(&dir),
        [("other.md".to_string(), ChangeKind::Added)]
    );
    undo_operation(&dir, None).unwrap();
    assert_eq!(
        fs::read_to_string(dir.join("sub/deep/n.md")).unwrap(),
        "new"
    );
    let _ = fs::remove_dir_all(dir);
}

#[test]
fn discard_restores_a_deleted_note_also_in_a_removed_folder() {
    let (dir, backend) = repo_with_commit("discard-del");
    fs::create_dir_all(dir.join("old")).unwrap();
    commit_file(&dir, &backend, "old/d.md", "deleted text", "add d");
    fs::remove_dir_all(dir.join("old")).unwrap();
    assert_eq!(
        changes_of(&dir),
        [("old/d.md".to_string(), ChangeKind::Deleted)]
    );
    discard_note(&dir, "old/d.md", None).unwrap();
    assert_eq!(
        fs::read_to_string(dir.join("old/d.md")).unwrap(),
        "deleted text"
    );
    assert!(changes_of(&dir).is_empty());
    undo_operation(&dir, None).unwrap();
    assert!(!dir.join("old/d.md").exists());
    let _ = fs::remove_dir_all(dir);
}

#[test]
fn discard_handles_the_two_sides_of_a_rename_one_at_a_time() {
    let (dir, _backend) = repo_with_commit("discard-rename");
    fs::rename(dir.join("a.md"), dir.join("b.md")).unwrap();
    let seen = changes_of(&dir);
    assert_eq!(
        seen,
        [
            ("a.md".to_string(), ChangeKind::Deleted),
            ("b.md".to_string(), ChangeKind::Added)
        ]
    );
    // The new name goes away, the old note stays deleted.
    discard_note(&dir, "b.md", None).unwrap();
    assert!(!dir.join("b.md").exists());
    assert_eq!(
        changes_of(&dir),
        [("a.md".to_string(), ChangeKind::Deleted)]
    );
    // The old name comes back.
    discard_note(&dir, "a.md", None).unwrap();
    assert_eq!(fs::read_to_string(dir.join("a.md")).unwrap(), "a");
    assert!(changes_of(&dir).is_empty());
    let _ = fs::remove_dir_all(dir);
}

/// Stages `name` with `text` the way `git add` outside the app does.
fn stage(dir: &Path, name: &str, text: &str) {
    fs::write(dir.join(name), text).unwrap();
    let repo = git2::Repository::open(dir).unwrap();
    let mut index = repo.index().unwrap();
    index.add_path(Path::new(name)).unwrap();
    index.write().unwrap();
}

/// `true` when the index holds `name` with `text`.
fn staged_with(dir: &Path, name: &str, text: &str) -> bool {
    let repo = git2::Repository::open(dir).unwrap();
    let index = repo.index().unwrap();
    index
        .get_path(Path::new(name), 0)
        .is_some_and(|entry| repo.find_blob(entry.id).unwrap().content() == text.as_bytes())
}

/// Whether one of the commits on HEAD has `name` in its tree.
fn in_any_commit(dir: &Path, name: &str) -> bool {
    let repo = git2::Repository::open(dir).unwrap();
    let mut walk = repo.revwalk().unwrap();
    walk.push_head().unwrap();
    let found = walk
        .map(|oid| repo.find_commit(oid.unwrap()).unwrap())
        .any(|c| c.tree().unwrap().get_path(Path::new(name)).is_ok());
    found
}

#[test]
fn discard_leaves_a_file_staged_outside_the_app_out_of_its_commits_and_staged() {
    let (dir, _backend) = repo_with_commit("discard-staged");
    stage(&dir, "b.md", "staged");
    fs::write(dir.join("a.md"), "edited").unwrap();
    discard_note(&dir, "a.md", None).unwrap();
    assert!(!in_any_commit(&dir, "b.md"));
    assert!(staged_with(&dir, "b.md", "staged"));
    // The note itself is committed and its index entry matches the commit.
    assert!(staged_with(&dir, "a.md", "a"));
    assert_eq!(changes_of(&dir), [("b.md".to_string(), ChangeKind::Added)]);
    undo_operation(&dir, None).unwrap();
    assert_eq!(fs::read_to_string(dir.join("a.md")).unwrap(), "edited");
}

#[test]
fn discard_of_a_new_note_removes_it_from_the_index_and_keeps_the_other_staged_file() {
    let (dir, _backend) = repo_with_commit("discard-new-staged");
    stage(&dir, "b.md", "staged");
    stage(&dir, "n.md", "new");
    discard_note(&dir, "n.md", None).unwrap();
    assert!(!dir.join("n.md").exists());
    let repo = git2::Repository::open(&dir).unwrap();
    assert!(repo
        .index()
        .unwrap()
        .get_path(Path::new("n.md"), 0)
        .is_none());
    assert!(!in_any_commit(&dir, "b.md"));
    assert!(staged_with(&dir, "b.md", "staged"));
}

#[test]
fn restore_leaves_a_file_staged_outside_the_app_out_of_its_commits_and_staged() {
    let (dir, backend) = repo_with_commit("restore-staged");
    let old = backend.repo.head().unwrap().peel_to_commit().unwrap().id();
    fs::write(dir.join("a.md"), "second").unwrap();
    backend.commit(Some("second"), None).unwrap();
    stage(&dir, "b.md", "staged");
    fs::write(dir.join("a.md"), "unsaved").unwrap();
    restore_note(&dir, "a.md", "a.md", &old.to_string(), None).unwrap();
    assert_eq!(fs::read_to_string(dir.join("a.md")).unwrap(), "a");
    assert!(!in_any_commit(&dir, "b.md"));
    assert!(staged_with(&dir, "b.md", "staged"));
}

#[test]
fn discard_refuses_unchanged_notes_and_paths_outside_the_vault() {
    let (dir, _backend) = repo_with_commit("discard-refuse");
    assert!(discard_note(&dir, "a.md", None)
        .unwrap_err()
        .detail
        .contains("no changes"));
    for bad in ["", "../x.md", "/etc/passwd", ".git/config", "sub/../a.md"] {
        assert!(discard_note(&dir, bad, None).is_err(), "{bad}");
    }
    let plain = temp("discard-nogit");
    assert!(discard_note(&plain, "a.md", None).unwrap_err().code == ErrorCode::NotARepository);
    let _ = fs::remove_dir_all(dir);
    let _ = fs::remove_dir_all(plain);
}

#[test]
fn the_error_of_a_note_named_network_plan_carries_its_own_code() {
    let (dir, backend) = repo_with_commit("discard-network");
    fs::create_dir_all(dir.join("Projects")).unwrap();
    commit_file(
        &dir,
        &backend,
        "Projects/Network plan.md",
        "plan",
        "add the plan",
    );
    let err = discard_note(&dir, "Projects/Network plan.md", None).unwrap_err();
    assert_eq!(err.code, ErrorCode::Unknown, "{err}");
    assert_eq!(
        err.detail,
        "Projects/Network plan.md has no changes to discard"
    );
    // HEAD~1 has no such note.
    let err = restore_note(&dir, "a.md", "Projects/Network plan.md", "HEAD~1", None).unwrap_err();
    assert_eq!(err.code, ErrorCode::NotFound, "{err}");
    let _ = fs::remove_dir_all(dir);
}

/// A vault with `a.md` committed twice (blobs with LF): the first and the second version. With
/// `autocrlf` the work tree has CRLF, as on Git for Windows. Returns the id of the first commit.
fn vault_with_two_versions(name: &str, autocrlf: bool) -> (crate::test_dir::TestDir, String) {
    let (dir, backend) = repo_with_commit(name);
    // Also set it off explicitly: the system config (Git for Windows) may turn it on.
    backend
        .repo
        .config()
        .unwrap()
        .set_str("core.autocrlf", if autocrlf { "true" } else { "false" })
        .unwrap();
    let eol = |text: &str| {
        if autocrlf {
            text.replace('\n', "\r\n")
        } else {
            text.to_owned()
        }
    };
    commit_file(&dir, &backend, "a.md", &eol("alpha\nbeta\n"), "first");
    let first = backend
        .repo
        .head()
        .unwrap()
        .peel_to_commit()
        .unwrap()
        .id()
        .to_string();
    commit_file(&dir, &backend, "a.md", &eol("alpha\ngamma\n"), "second");
    (dir, first)
}

#[test]
fn restore_and_undo_keep_the_line_endings_of_the_work_tree_with_and_without_autocrlf() {
    for autocrlf in [false, true] {
        let eol = if autocrlf { "\r\n" } else { "\n" };
        let (dir, first) = vault_with_two_versions("restore-crlf", autocrlf);
        assert!(changes_of(&dir).is_empty(), "autocrlf={autocrlf}");

        restore_note(&dir, "a.md", "a.md", &first, None).unwrap();
        assert_eq!(
            fs::read_to_string(dir.join("a.md")).unwrap(),
            format!("alpha{eol}beta{eol}"),
            "autocrlf={autocrlf}"
        );
        assert!(changes_of(&dir).is_empty(), "autocrlf={autocrlf}");

        undo_operation(&dir, None).unwrap();
        assert_eq!(
            fs::read_to_string(dir.join("a.md")).unwrap(),
            format!("alpha{eol}gamma{eol}"),
            "autocrlf={autocrlf}"
        );
        assert!(changes_of(&dir).is_empty(), "autocrlf={autocrlf}");
        let _ = fs::remove_dir_all(dir);
    }
}

#[test]
fn restore_of_the_version_the_note_has_is_refused_with_and_without_autocrlf() {
    for autocrlf in [false, true] {
        let (dir, _) = vault_with_two_versions("restore-same-crlf", autocrlf);
        let err = restore_note(&dir, "a.md", "a.md", "HEAD", None).unwrap_err();
        assert!(err.detail.contains("already"), "autocrlf={autocrlf}: {err}");
        assert!(changes_of(&dir).is_empty(), "autocrlf={autocrlf}");
        let _ = fs::remove_dir_all(dir);
    }
}

/// A vault with many notes after the rename `a.md` -> `b.md`, which changed the link in
/// `links.md`.
fn renamed_in_a_large_vault(name: &str) -> (crate::test_dir::TestDir, Git2Backend) {
    let (dir, backend) = repo_with_commit(name);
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
        || undo_operation(dir, None),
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

#[test]
fn an_undo_whose_branch_cannot_move_leaves_head_and_the_working_tree() {
    let (dir, backend) = renamed_in_a_large_vault("undo-locked-ref");
    let before = head_of(&backend);
    let branch = backend.repo.head().unwrap().name().unwrap().to_owned();
    fs::write(dir.join(".git").join(format!("{branch}.lock")), "").unwrap();
    assert!(undo_operation(&dir, None).is_err());
    assert_eq!(head_of(&backend), before);
    assert_eq!(fs::read_to_string(dir.join("b.md")).unwrap(), "a");
    assert!(!dir.join("a.md").exists());
    assert_eq!(
        fs::read_to_string(dir.join("links.md")).unwrap(),
        "[[b]]\n\n\n\nend\n"
    );
    assert!(changes_of(&dir).is_empty());
}
