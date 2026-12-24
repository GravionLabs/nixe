use super::*;
use crate::test_dir::TestDir;
use std::fs;

fn repo(name: &str) -> TestDir {
    let dir = TestDir::new(&format!("nixe-ops-{name}-"));
    let r = git2::Repository::init(&dir).unwrap();
    let mut cfg = r.config().unwrap();
    cfg.set_str("user.name", "T").unwrap();
    cfg.set_str("user.email", "t@example.com").unwrap();
    dir
}

fn rename(root: &Path, from: &str, to: &str) -> Result<(), String> {
    commit_around(
        root,
        "rename",
        None,
        || fs::rename(root.join(from), root.join(to)).map_err(|e| e.to_string()),
        |_| ("rename", format!("rename: {from} -> {to}")),
    )
}

fn log(root: &Path) -> Vec<String> {
    let r = git2::Repository::open(root).unwrap();
    let mut walk = r.revwalk().unwrap();
    walk.push_head().unwrap();
    walk.map(|o| {
        r.find_commit(o.unwrap())
            .unwrap()
            .summary()
            .unwrap()
            .unwrap_or("")
            .to_owned()
    })
    .collect()
}

#[test]
fn formats_names_and_kinds() {
    let root = Path::new("/v");
    assert_eq!(display(root, Path::new("/v/a/b.md")), "a/b.md");
    assert_eq!(links_suffix(0), "");
    assert_eq!(links_suffix(1), ", links in 1 note");
    assert_eq!(links_suffix(9), ", links in 9 notes");
    assert_eq!(rename_kind("a/x.md", "a/y.md"), "rename");
    assert_eq!(rename_kind("a/x.md", "b/x.md"), "move");
    assert_eq!(rename_kind("x.md", "b/x.md"), "move");
}

#[test]
fn an_operation_is_one_commit_after_the_open_edits() {
    let root = repo("commit");
    fs::write(root.join("a.md"), "one").unwrap();
    git::vault_commit(&root, Some("init"), None).unwrap();
    fs::write(root.join("a.md"), "edited").unwrap();
    rename(&root, "a.md", "b.md").unwrap();
    assert_eq!(
        log(&root),
        ["rename: a.md -> b.md", "checkpoint before rename", "init"]
    );
    let op = git::last_operation(&root).unwrap().unwrap();
    assert_eq!(op.kind, "rename");
    assert_eq!(op.message, "rename: a.md -> b.md");
    // The operation commit holds only the rename.
    let r = git2::Repository::open(&root).unwrap();
    let c = r.head().unwrap().peel_to_commit().unwrap();
    let diff = r
        .diff_tree_to_tree(
            Some(&c.parent(0).unwrap().tree().unwrap()),
            Some(&c.tree().unwrap()),
            None,
        )
        .unwrap();
    assert_eq!(diff.deltas().len(), 2);
}

#[test]
fn undo_reverts_the_operation_also_after_later_edits() {
    let root = repo("undo");
    fs::write(root.join("a.md"), "one").unwrap();
    fs::write(root.join("c.md"), "other").unwrap();
    git::vault_commit(&root, Some("init"), None).unwrap();
    rename(&root, "a.md", "b.md").unwrap();
    fs::write(root.join("c.md"), "other, edited").unwrap();
    let undone = git::undo_operation(&root, None).unwrap();
    assert_eq!(undone.message, "rename: a.md -> b.md");
    assert_eq!(fs::read_to_string(root.join("a.md")).unwrap(), "one");
    assert!(!root.join("b.md").exists());
    assert_eq!(
        fs::read_to_string(root.join("c.md")).unwrap(),
        "other, edited"
    );
    assert!(git::vault_status(&root)
        .unwrap()
        .unwrap()
        .changes
        .is_empty());
    // Undone once: nothing left to undo.
    assert!(git::last_operation(&root).unwrap().is_none());
    assert!(git::undo_operation(&root, None).is_err());
}

#[test]
fn a_conflicting_undo_is_refused_and_changes_nothing() {
    let root = repo("conflict");
    fs::write(root.join("a.md"), "one").unwrap();
    git::vault_commit(&root, Some("init"), None).unwrap();
    rename(&root, "a.md", "b.md").unwrap();
    // A new note takes the old name: the revert would restore a.md over it.
    fs::write(root.join("a.md"), "new note").unwrap();
    git::vault_commit(&root, Some("later"), None).unwrap();
    let before = log(&root);
    let err = git::undo_operation(&root, None).unwrap_err();
    assert_eq!(err.code, crate::command_error::ErrorCode::Conflict);
    assert!(err.detail.contains("nothing was changed"), "{err}");
    assert_eq!(log(&root), before);
    assert_eq!(fs::read_to_string(root.join("a.md")).unwrap(), "new note");
    assert!(root.join("b.md").exists());
}

#[test]
fn open_edits_are_committed_before_an_undo() {
    let root = repo("dirty");
    fs::write(root.join("a.md"), "one").unwrap();
    git::vault_commit(&root, Some("init"), None).unwrap();
    rename(&root, "a.md", "b.md").unwrap();
    fs::write(root.join("b.md"), "edited").unwrap();
    git::undo_operation(&root, None).unwrap();
    assert_eq!(fs::read_to_string(root.join("a.md")).unwrap(), "edited");
    assert!(log(&root).contains(&"checkpoint before undo".to_string()));
}

#[test]
fn without_git_the_operation_just_runs() {
    let dir = TestDir::new("nixe-ops-nogit-");
    fs::write(dir.join("a.md"), "x").unwrap();
    rename(&dir, "a.md", "b.md").unwrap();
    assert!(dir.join("b.md").exists());
    assert!(!dir.join(".git").exists());
    assert!(git::last_operation(&dir).unwrap().is_none());
    assert!(git::undo_operation(&dir, None).is_err());
}

#[test]
fn a_failing_operation_writes_no_commit() {
    let root = repo("fail");
    fs::write(root.join("a.md"), "one").unwrap();
    git::vault_commit(&root, Some("init"), None).unwrap();
    assert!(rename(&root, "missing.md", "b.md").is_err());
    assert_eq!(log(&root), ["init"]);
}

#[test]
fn history_entries_carry_their_operation() {
    let root = repo("history");
    fs::write(root.join("a.md"), "one").unwrap();
    git::vault_commit(&root, Some("init"), None).unwrap();
    rename(&root, "a.md", "b.md").unwrap();
    let h = git::note_history(&root, "b.md", 0, 10).unwrap();
    assert_eq!(h[0].operation.as_deref(), Some("rename"));
    assert_eq!(h[0].message, "rename: a.md -> b.md");
    assert_eq!(h[1].operation, None);
}

/// A Git vault with `Books/Emma.epub`, a highlight and a reading position of it, keyed by the
/// name of the vault folder as the app keys them.
fn book_vault(name: &str) -> (TestDir, String, crate::highlights::Highlight) {
    use crate::{highlights, reading};
    let root = repo(name);
    let vault = root.file_name().unwrap().to_str().unwrap().to_owned();
    fs::create_dir_all(root.join("Books/Austen")).unwrap();
    fs::write(root.join("Books/Emma.epub"), "epub").unwrap();
    fs::write(root.join("Books/Austen/.keep"), "").unwrap();
    let h = highlights::add(
        &root,
        highlights::NewHighlight {
            kind: Some(highlights::Kind::Epub),
            root: vault.clone(),
            path: "Books/Emma.epub".into(),
            cfi: Some("epubcfi(/6/4!/4/2,/1:0,/1:5)".into()),
            quote: "Emma Woodhouse".into(),
            comment: "my comment".into(),
            ..Default::default()
        },
    )
    .unwrap();
    let position = format!(r#"{{"root":"{vault}","path":"Books/Emma.epub","cfi":"c"}}"#);
    reading::write_position(
        &root,
        reading::Kind::Epub,
        &format!("{vault}:Books/Emma.epub"),
        &position,
    )
    .unwrap();
    git::vault_commit(&root, Some("init"), None).unwrap();
    (root, vault, h)
}

fn position_path(root: &Path, vault: &str, path: &str) -> Option<String> {
    let text = crate::reading::read_position(
        root,
        crate::reading::Kind::Epub,
        &format!("{vault}:{path}"),
    )?;
    let value: serde_json::Value = serde_json::from_str(&text).unwrap();
    Some(value["path"].as_str().unwrap().to_owned())
}

#[test]
fn a_moved_book_keeps_its_highlights_and_position_and_undo_moves_them_back() {
    use crate::highlights;
    let (root, vault, h) = book_vault("book");
    super::rename(
        &root,
        &root.join("Books/Emma.epub"),
        &root.join("Books/Austen/Emma.epub"),
        None,
        |_| None,
    )
    .unwrap();
    let moved = highlights::list(&root, &vault, "Books/Austen/Emma.epub", None);
    assert_eq!(moved.len(), 1, "{moved:?}");
    assert_eq!(
        (moved[0].id.as_str(), moved[0].comment.as_str()),
        (h.id.as_str(), "my comment")
    );
    assert!(highlights::list(&root, &vault, "Books/Emma.epub", None).is_empty());
    assert_eq!(
        position_path(&root, &vault, "Books/Austen/Emma.epub").as_deref(),
        Some("Books/Austen/Emma.epub")
    );
    assert_eq!(position_path(&root, &vault, "Books/Emma.epub"), None);
    // The rename, the highlights and the position are one commit.
    assert_eq!(
        log(&root)[0],
        "move: Books/Emma.epub -> Books/Austen/Emma.epub"
    );
    assert!(git::vault_status(&root)
        .unwrap()
        .unwrap()
        .changes
        .is_empty());

    git::undo_operation(&root, None).unwrap();
    assert!(root.join("Books/Emma.epub").exists());
    assert_eq!(
        highlights::list(&root, &vault, "Books/Emma.epub", None),
        vec![h]
    );
    assert!(highlights::list(&root, &vault, "Books/Austen/Emma.epub", None).is_empty());
    assert_eq!(
        position_path(&root, &vault, "Books/Emma.epub").as_deref(),
        Some("Books/Emma.epub")
    );
    assert_eq!(position_path(&root, &vault, "Books/Austen/Emma.epub"), None);
}

#[test]
fn a_renamed_folder_takes_the_highlights_and_positions_of_its_books_and_undo_restores_them() {
    use crate::highlights;
    let (root, vault, h) = book_vault("folder");
    super::rename(
        &root,
        &root.join("Books"),
        &root.join("Library"),
        None,
        |_| None,
    )
    .unwrap();
    let moved = highlights::list(&root, &vault, "Library/Emma.epub", None);
    assert_eq!(moved.iter().map(|m| &m.id).collect::<Vec<_>>(), [&h.id]);
    assert_eq!(
        position_path(&root, &vault, "Library/Emma.epub").as_deref(),
        Some("Library/Emma.epub")
    );
    git::undo_operation(&root, None).unwrap();
    assert_eq!(
        highlights::list(&root, &vault, "Books/Emma.epub", None),
        vec![h]
    );
    assert!(position_path(&root, &vault, "Books/Emma.epub").is_some());
    assert_eq!(position_path(&root, &vault, "Library/Emma.epub"), None);
}

#[test]
fn a_book_of_a_further_root_nested_in_the_vault_is_not_touched() {
    use crate::highlights;
    let (root, _, _) = book_vault("nested");
    let nested = highlights::add(
        &root,
        highlights::NewHighlight {
            kind: Some(highlights::Kind::Pdf),
            root: "Books".into(),
            path: "Emma.epub".into(),
            page: Some(1),
            quote: "q".into(),
            ..Default::default()
        },
    )
    .unwrap();
    super::rename(
        &root,
        &root.join("Books"),
        &root.join("Library"),
        None,
        |_| None,
    )
    .unwrap();
    assert_eq!(
        highlights::list(&root, "Books", "Emma.epub", None),
        vec![nested]
    );
}

fn role_vault(name: &str) -> TestDir {
    use crate::vault::config;
    let root = repo(name);
    fs::create_dir_all(root.join("Areas/Clip")).unwrap();
    fs::write(root.join("Areas/a.md"), "one").unwrap();
    fs::write(root.join("Areas/Clip/c.md"), "clip").unwrap();
    fs::write(root.join("n.md"), "see [[Areas/a]]").unwrap();
    fs::create_dir_all(root.join(".nixe")).unwrap();
    fs::write(
        root.join(config::SOURCE),
        r#"{"folders": {"resources": "Areas", "clippings": "Areas/Clip"}}"#,
    )
    .unwrap();
    root
}

#[test]
fn renaming_the_folder_of_a_role_moves_the_roles_below_it_and_the_links() {
    use crate::vault::config;
    let root = role_vault("role-rename");
    let none = |_: &[String]| Some(vec!["n.md".to_owned()]);
    rename_role_folder(&root, "resources", "Bereiche", None, None, none).unwrap();
    assert!(root.join("Bereiche/a.md").exists() && !root.join("Areas").exists());
    let cfg = config::Config::load(&root);
    assert_eq!(cfg.role_folder("resources").as_deref(), Some("Bereiche"));
    assert_eq!(
        cfg.role_folder("clippings").as_deref(),
        Some("Bereiche/Clip")
    );
    let note = fs::read_to_string(root.join("n.md")).unwrap();
    assert!(!note.contains("Areas") && note.contains("[["), "{note}");
}

#[test]
fn the_folder_to_rename_can_be_given_after_the_role_changed() {
    use crate::vault::config;
    let root = role_vault("role-from");
    fs::write(
        root.join(config::SOURCE),
        r#"{"folders": {"resources": "Bereiche", "clippings": "Areas/Clip"}}"#,
    )
    .unwrap();
    rename_role_folder(&root, "resources", "Bereiche", Some("Areas"), None, |_| {
        None
    })
    .unwrap();
    assert!(root.join("Bereiche/a.md").exists());
    let cfg = config::Config::load(&root);
    assert_eq!(cfg.role_folder("resources").as_deref(), Some("Bereiche"));
    assert_eq!(
        cfg.role_folder("clippings").as_deref(),
        Some("Bereiche/Clip")
    );
}

#[test]
fn a_rename_onto_an_existing_folder_is_refused_and_changes_nothing() {
    use crate::vault::config;
    let root = role_vault("role-exists");
    fs::create_dir_all(root.join("Bereiche")).unwrap();
    let before = fs::read_to_string(root.join(config::SOURCE)).unwrap();
    let err = rename_role_folder(&root, "resources", "Bereiche", None, None, |_| None).unwrap_err();
    assert!(err.starts_with(TARGET_EXISTS), "{err}");
    assert!(root.join("Areas/a.md").exists());
    assert_eq!(
        fs::read_to_string(root.join(config::SOURCE)).unwrap(),
        before
    );
    assert!(rename_role_folder(&root, "resources", "../x", None, None, |_| None).is_err());
    assert!(rename_role_folder(&root, "nope", "X", None, None, |_| None).is_err());
}

#[test]
fn a_rename_moves_the_roles_in_the_same_commit_and_undo_restores_both() {
    use crate::vault::config;
    let root = repo("roles");
    fs::create_dir_all(root.join("In")).unwrap();
    fs::write(root.join("In/a.md"), "one").unwrap();
    fs::create_dir_all(root.join(".nixe")).unwrap();
    fs::write(
        root.join(config::SOURCE),
        "{\n  \"folders\": {\"inbox\": \"In\"}\n}",
    )
    .unwrap();
    git::vault_commit(&root, Some("init"), None).unwrap();
    commit_around(
        &root,
        "rename",
        None,
        || {
            fs::rename(root.join("In"), root.join("Eingang")).map_err(|e| e.to_string())?;
            config::rename_roles(&root, "In", "Eingang")
        },
        |_| ("rename", "rename: In -> Eingang".into()),
    )
    .unwrap();
    assert_eq!(log(&root), ["rename: In -> Eingang", "init"]);
    assert_eq!(
        config::Config::load(&root).role_folder("inbox").as_deref(),
        Some("Eingang")
    );
    assert!(git::vault_status(&root)
        .unwrap()
        .unwrap()
        .changes
        .is_empty());
    git::undo_operation(&root, None).unwrap();
    assert!(root.join("In/a.md").exists());
    assert_eq!(
        config::Config::load(&root).role_folder("inbox").as_deref(),
        Some("In")
    );
}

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
    super::rename(root, &root.join(from), &root.join(to), None, |_| None).unwrap();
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

    git::undo_operation(&root, None).unwrap();
    assert_eq!(read(&root, "Links/.archive/A.html"), "copy of A");
    assert_eq!(read(&root, "Links/A.md"), link_note(&[HTML]));
    assert!(!root.join("Other/.archive").exists());
}

#[test]
fn a_renamed_link_note_keeps_its_archive_working() {
    let root = link_vault("archive-rename");
    tree_move(&root, "Links/A.md", "Links/B.md");
    assert!(read(&root, "Links/B.md").contains(".archive/B.html"));
    assert_eq!(read(&root, "Links/.archive/B.html"), "copy of A");
    git::undo_operation(&root, None).unwrap();
    assert_eq!(read(&root, "Links/.archive/A.html"), "copy of A");
    assert!(!root.join("Links/.archive/B.html").exists());
}

#[test]
fn a_taken_archive_name_is_not_overwritten() {
    let root = link_vault("archive-taken");
    put(&root, "Other/.archive/A.html", "someone else's");
    tree_move(&root, "Links/A.md", "Other/A.md");
    assert_eq!(read(&root, "Other/.archive/A.html"), "someone else's");
    assert_eq!(read(&root, "Other/.archive/A 2.html"), "copy of A");
    assert!(read(&root, "Other/A.md").contains(".archive/A 2.html"));
    git::undo_operation(&root, None).unwrap();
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
    git::undo_operation(&root, None).unwrap();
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
    git::undo_operation(&root, None).unwrap();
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
    manage::undo_follow(&root, &manage::steps_of(message));
    assert_eq!(read(&root, "a.md"), "one");
    assert_eq!(read(&root, ".archive/b"), "two");
}
