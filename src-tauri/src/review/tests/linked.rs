//! A linked folder of a shared vault does not lead a finish out of the vault.

use std::os::unix::fs::symlink;
use std::path::PathBuf;

use super::*;

/// A review branch that changes `notes/x.md`, deletes `notes/gone.md` and adds `notes/new.md` and
/// `notes/deep/new.md`, next to a change of `a.md`. In the vault `notes` links to `<base>/<target>`,
/// a folder with `x.md` (`outside`) and `gone.md`.
fn linked(name: &str, target: &str, outside: &str) -> (TestDir, PathBuf, Repository, PathBuf) {
    let base = temp(name);
    let vault = base.join("vault");
    fs::create_dir_all(vault.join("notes/deep")).unwrap();
    let repo = Repository::init(&vault).unwrap();
    let mut cfg = repo.config().unwrap();
    cfg.set_str("user.name", "Tester").unwrap();
    cfg.set_str("user.email", "t@example.com").unwrap();
    cfg.set_str("core.autocrlf", "false").unwrap();
    commit(
        &vault,
        &repo,
        &[
            ("a.md", Some(BASE)),
            ("notes/x.md", Some(BASE)),
            ("notes/gone.md", Some("bye\n")),
        ],
        "init",
    );
    on_branch(
        &vault,
        &repo,
        "claude/x",
        &[
            ("a.md", Some(THEIRS)),
            ("notes/x.md", Some(THEIRS)),
            ("notes/gone.md", None),
            ("notes/new.md", Some("new\n")),
            ("notes/deep/new.md", Some("new\n")),
        ],
    );
    fs::remove_dir_all(vault.join("notes")).unwrap();
    let target = base.join(target);
    fs::create_dir_all(&target).unwrap();
    fs::write(target.join("x.md"), outside).unwrap();
    fs::write(target.join("gone.md"), "bye\n").unwrap();
    symlink(&target, vault.join("notes")).unwrap();
    (base, vault, repo, target)
}

fn assert_nothing_changed(vault: &Path, repo: &Repository, head: git2::Oid, outside: &Path) {
    let mut names: Vec<String> = fs::read_dir(outside)
        .unwrap()
        .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
        .collect();
    names.sort();
    assert_eq!(names, ["gone.md", "x.md"]);
    assert_eq!(fs::read_to_string(outside.join("x.md")).unwrap(), BASE);
    assert_eq!(fs::read_to_string(vault.join("a.md")).unwrap(), BASE);
    assert_eq!(repo.head().unwrap().target().unwrap(), head);
}

#[test]
fn a_note_below_a_folder_linked_out_of_the_vault_stops_the_finish() {
    let (_base, vault, repo, outside) = linked("linked-out", "outside", BASE);
    let head = repo.head().unwrap().target().unwrap();
    let all = || vec![accept(0), accept(1)];
    for (path, hunks) in [
        ("notes/new.md", vec![accept(0)]),
        ("notes/deep/new.md", vec![accept(0)]),
        ("notes/x.md", all()),
        ("notes/gone.md", vec![accept(0)]),
    ] {
        for resolve in [None, Some(Resolve::Branch)] {
            let second = NoteDecision {
                resolve,
                ..note(path, hunks.clone())
            };
            let result = finish(&vault, &repo, &[note("a.md", all()), second], false);
            let err = result.expect_err(path);
            assert!(err.contains(path), "{err}");
            assert_nothing_changed(&vault, &repo, head, &outside);
        }
    }
}

#[test]
fn a_conflict_shows_no_text_from_outside_the_vault() {
    let (_base, vault, repo, _) = linked("linked-read", "outside", "secret\n");
    let decision = note("notes/x.md", vec![accept(0), accept(1)]);
    let err = finish(&vault, &repo, &[decision], false).unwrap_err();
    assert!(err.contains("notes/x.md"), "{err}");
    assert!(!err.contains("secret"), "{err}");
}

#[test]
fn a_note_that_is_a_link_out_of_the_vault_is_not_read() {
    let (base, vault, repo, outside) = linked("linked-file", "outside", "secret\n");
    fs::remove_file(vault.join("notes")).unwrap();
    fs::create_dir_all(vault.join("notes")).unwrap();
    symlink(outside.join("x.md"), vault.join("notes/x.md")).unwrap();
    let decision = note("notes/x.md", vec![accept(0), accept(1)]);
    let err = finish(&vault, &repo, &[decision], false).unwrap_err();
    assert!(err.contains("notes/x.md"), "{err}");
    assert_eq!(
        fs::read_to_string(base.join("outside/x.md")).unwrap(),
        "secret\n"
    );
}

#[test]
fn a_kept_note_below_a_linked_folder_does_not_stop_the_finish() {
    let (_base, vault, repo, outside) = linked("linked-mine", "outside", BASE);
    let decisions = [
        note("a.md", vec![accept(0), accept(1)]),
        NoteDecision {
            resolve: Some(Resolve::Mine),
            ..note("notes/x.md", vec![accept(0)])
        },
    ];
    let out = finish(&vault, &repo, &decisions, false).unwrap();
    assert_eq!(out.applied, ["a.md"]);
    assert_eq!(fs::read_to_string(outside.join("x.md")).unwrap(), BASE);
}
