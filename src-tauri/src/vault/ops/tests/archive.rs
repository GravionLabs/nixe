//! The archive files of link notes in a tree rename or move (#1839).

use super::*;
use crate::links::follow;

const HTML: &str = ".archive/A.html";

fn link_note(files: &[&str]) -> String {
    let list: String = files.iter().map(|f| format!("  - {f}\n")).collect();
    format!("---\ntype: link\nurl: https://a.test\narchive:\n{list}---\n")
}

fn put(root: &Path, path: &str, text: &str) {
    let file = root.join(path);
    fs::create_dir_all(file.parent().unwrap()).unwrap();
    fs::write(file, text).unwrap();
}

/// A Git vault with the link note `Links/A.md` and its ignored archive file.
fn link_vault(name: &str) -> TestDir {
    let root = repo(name);
    put(&root, ".gitignore", "Links/.archive/\n");
    put(&root, "Links/A.md", &link_note(&[HTML]));
    put(&root, "Links/.archive/A.html", "copy of A");
    fs::create_dir_all(root.join("Other")).unwrap();
    git::vault_commit(&root, Some("init"), None).unwrap();
    root
}

fn tree_move(root: &Path, from: &str, to: &str) {
    crate::vault::ops::rename(root, &root.join(from), &root.join(to), None, |_| None).unwrap();
}

fn read(root: &Path, path: &str) -> String {
    fs::read_to_string(root.join(path)).unwrap_or_default()
}

#[test]
fn a_moved_link_note_takes_its_archive_and_undo_brings_both_back() {
    let root = link_vault("archive-move");
    tree_move(&root, "Links/A.md", "Other/A.md");
    assert_eq!(read(&root, "Other/.archive/A.html"), "copy of A");
    assert!(!root.join("Links/.archive/A.html").exists());
    assert!(read(&root, "Other/A.md").contains(HTML));
    // The archive file is in no commit.
    assert!(git::vault_status(&root)
        .unwrap()
        .unwrap()
        .changes
        .is_empty());

    git::undo_operation(&root, None, None).unwrap();
    assert_eq!(read(&root, "Links/.archive/A.html"), "copy of A");
    // Git checks the note out with CRLF with `core.autocrlf` (Git for Windows).
    let note = read(&root, "Links/A.md").replace("\r\n", "\n");
    assert_eq!(note, link_note(&[HTML]));
    assert!(!root.join("Other/.archive").exists());
}

#[test]
fn a_renamed_link_note_keeps_its_archive_working() {
    let root = link_vault("archive-rename");
    tree_move(&root, "Links/A.md", "Links/B.md");
    assert!(read(&root, "Links/B.md").contains(".archive/B.html"));
    assert_eq!(read(&root, "Links/.archive/B.html"), "copy of A");
    git::undo_operation(&root, None, None).unwrap();
    assert_eq!(read(&root, "Links/.archive/A.html"), "copy of A");
    assert!(!root.join("Links/.archive/B.html").exists());
}

#[test]
fn undo_of_a_case_only_rename_keeps_the_archive_file() {
    let root = link_vault("archive-case");
    tree_move(&root, "Links/A.md", "Links/a.md");
    assert_eq!(read(&root, "Links/.archive/a.html"), "copy of A");
    git::undo_operation(&root, None, None).unwrap();
    let names: Vec<_> = fs::read_dir(root.join("Links/.archive"))
        .unwrap()
        .map(|entry| entry.unwrap().file_name())
        .collect();
    assert_eq!(names, ["A.html"]);
    assert_eq!(read(&root, "Links/.archive/A.html"), "copy of A");
}

#[test]
fn a_taken_archive_name_is_not_overwritten() {
    let root = link_vault("archive-taken");
    put(&root, "Other/.archive/A.html", "someone else's");
    tree_move(&root, "Links/A.md", "Other/A.md");
    assert_eq!(read(&root, "Other/.archive/A.html"), "someone else's");
    assert_eq!(read(&root, "Other/.archive/A 2.html"), "copy of A");
    assert!(read(&root, "Other/A.md").contains(".archive/A 2.html"));
    git::undo_operation(&root, None, None).unwrap();
    assert_eq!(read(&root, "Links/.archive/A.html"), "copy of A");
    assert_eq!(read(&root, "Other/.archive/A.html"), "someone else's");
}

#[test]
fn an_archive_file_of_another_note_is_copied_and_not_taken() {
    let root = link_vault("archive-shared");
    put(&root, "Links/Twin.md", &link_note(&[HTML]));
    tree_move(&root, "Links/A.md", "Other/A.md");
    assert_eq!(read(&root, "Links/.archive/A.html"), "copy of A");
    assert_eq!(read(&root, "Other/.archive/A.html"), "copy of A");
    git::undo_operation(&root, None, None).unwrap();
    assert_eq!(read(&root, "Links/.archive/A.html"), "copy of A");
    assert!(!root.join("Other/.archive/A.html").exists());
}

#[test]
fn several_notes_and_a_whole_folder_keep_their_archives() {
    let root = link_vault("archive-many");
    put(&root, "Links/C.md", &link_note(&[".archive/C.html"]));
    put(&root, "Links/.archive/C.html", "copy of C");
    tree_move(&root, "Links/A.md", "Other/A.md");
    tree_move(&root, "Links/C.md", "Other/C.md");
    assert_eq!(read(&root, "Other/.archive/A.html"), "copy of A");
    assert_eq!(read(&root, "Other/.archive/C.html"), "copy of C");

    tree_move(&root, "Other", "Moved");
    assert_eq!(read(&root, "Moved/.archive/A.html"), "copy of A");
    assert!(read(&root, "Moved/A.md").contains(HTML));
    git::undo_operation(&root, None, None).unwrap();
    assert_eq!(read(&root, "Other/.archive/A.html"), "copy of A");
    assert_eq!(read(&root, "Other/.archive/C.html"), "copy of C");
    assert!(!root.join("Moved").exists());
}

#[test]
fn without_git_the_archive_follows_and_other_notes_are_left_alone() {
    let root = TestDir::new("nixe-ops-archive-plain-");
    put(&root, "Links/A.md", &link_note(&[HTML]));
    put(&root, "Links/.archive/A.html", "copy of A");
    put(
        &root,
        "Links/Note.md",
        "---\narchive:\n  - .archive/N.html\n---\n",
    );
    put(&root, "Links/.archive/N.html", "not a link note");
    fs::create_dir_all(root.join("Other")).unwrap();
    tree_move(&root, "Links/A.md", "Other/A.md");
    tree_move(&root, "Links/Note.md", "Other/Note.md");
    assert_eq!(read(&root, "Other/.archive/A.html"), "copy of A");
    assert_eq!(read(&root, "Links/.archive/N.html"), "not a link note");
}

#[test]
fn a_commit_message_cannot_move_files_outside_the_archive_folders() {
    let root = TestDir::new("nixe-ops-archive-forged-");
    put(&root, "a.md", "one");
    let message = r#"x
Nixe-Archive: {"from":"b.md","to":"a.md"}
Nixe-Archive: {"from":"../.archive/a","to":".archive/b"}"#;
    put(&root, ".archive/b", "two");
    follow::undo_follow(&root, &follow::steps_of(message));
    assert_eq!(read(&root, "a.md"), "one");
    assert_eq!(read(&root, ".archive/b"), "two");
}
