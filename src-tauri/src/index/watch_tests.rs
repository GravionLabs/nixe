//! What one batch of the vault watcher means (`watch::map_events`) and what it does to the index.

use std::fs;
use std::path::{Path, PathBuf};

use rusqlite::Connection;

use super::scan::ScanSummary;
use super::tests::{run, setup, write};
use super::*;
use crate::index::watch::{apply_changes, map_events, ChangeKind, VaultChange};
use crate::vault::WALKS;

fn events(root: &Path, conn: &Connection, rels: &[&str]) -> Vec<VaultChange> {
    let raw: Vec<PathBuf> = rels.iter().map(|r| root.join(r)).collect();
    map_events(conn, root, &raw).unwrap()
}

fn kinds(changes: &[VaultChange]) -> Vec<(&str, ChangeKind)> {
    changes.iter().map(|c| (c.path.as_str(), c.kind)).collect()
}

#[test]
fn maps_create_modify_and_remove_by_what_is_on_disk() {
    let (root, mut conn) = setup("map");
    write(&root, "keep.md", "one");
    write(&root, "gone.md", "two two");
    run(&mut conn, &root);
    write(&root, "keep.md", "changed text");
    write(&root, "new/fresh.md", "x");
    fs::remove_file(root.join("gone.md")).unwrap();
    let changes = events(&root, &conn, &["keep.md", "new/fresh.md", "gone.md"]);
    assert_eq!(
        kinds(&changes),
        [
            ("gone.md", ChangeKind::Remove),
            ("keep.md", ChangeKind::Modify),
            ("new/fresh.md", ChangeKind::Create)
        ]
    );
}

#[test]
fn ignores_hidden_vault_folders_and_outside_paths() {
    let (root, conn) = setup("ignored");
    write(&root, ".git/x.md", "x");
    write(&root, ".obsidian/y.json", "y");
    let outside = root.parent().unwrap().join("other.md");
    fs::write(&outside, "z").unwrap();
    let raw = vec![
        root.join(".git/x.md"),
        root.join(".obsidian/y.json"),
        outside,
    ];
    assert!(map_events(&conn, &root, &raw).unwrap().is_empty());
}

#[test]
fn a_moved_file_is_one_rename() {
    let (root, mut conn) = setup("rename");
    write(&root, "old.md", "same size");
    run(&mut conn, &root);
    fs::create_dir_all(root.join("dir")).unwrap();
    fs::rename(root.join("old.md"), root.join("dir/new.md")).unwrap();
    let changes = events(&root, &conn, &["old.md", "dir/new.md"]);
    assert_eq!(
        changes,
        [VaultChange {
            path: "dir/new.md".into(),
            kind: ChangeKind::Rename,
            from: Some("old.md".into())
        }]
    );
}

/// Sets the modification time of `rel` to `secs` after the epoch.
fn set_mtime(root: &Path, rel: &str, secs: u64) {
    fs::File::options()
        .write(true)
        .open(root.join(rel))
        .unwrap()
        .set_modified(std::time::UNIX_EPOCH + std::time::Duration::from_secs(secs))
        .unwrap();
}

fn renames(changes: &[VaultChange]) -> Vec<(&str, &str)> {
    changes
        .iter()
        .filter_map(|c| Some((c.from.as_deref()?, c.path.as_str())))
        .collect()
}

/// Indexes `old` with `before`, replaces it by `new` with `after` (modified at
/// `after_secs`) and maps both paths.
fn replaced(
    name: &str,
    (old, before): (&str, &str),
    (new, after): (&str, &str),
    after_secs: u64,
) -> Vec<VaultChange> {
    let (root, mut conn) = setup(name);
    write(&root, old, before);
    set_mtime(&root, old, 1_000);
    run(&mut conn, &root);
    fs::remove_file(root.join(old)).unwrap();
    write(&root, new, after);
    set_mtime(&root, new, after_secs);
    events(&root, &conn, &[old, new])
}

const REMOVE_AND_CREATE: [(&str, ChangeKind); 2] =
    [("A.md", ChangeKind::Remove), ("B.md", ChangeKind::Create)];

#[test]
fn two_empty_notes_are_no_rename() {
    let changes = replaced("empty-pair", ("A.md", ""), ("B.md", ""), 2_000);
    assert_eq!(kinds(&changes), REMOVE_AND_CREATE);
}

#[test]
fn two_notes_of_the_same_size_and_other_content_are_no_rename() {
    // Also when the time was preserved: the content decides for a note.
    for secs in [1_000, 2_000] {
        let changes = replaced("other-text", ("A.md", "one"), ("B.md", "two"), secs);
        assert_eq!(kinds(&changes), REMOVE_AND_CREATE, "{secs}");
    }
}

#[test]
fn two_other_files_of_the_same_size_are_no_rename() {
    let changes = replaced("other-bytes", ("a.png", "one"), ("b.png", "two"), 2_000);
    assert_eq!(
        kinds(&changes),
        [("a.png", ChangeKind::Remove), ("b.png", ChangeKind::Create)]
    );
}

#[test]
fn a_note_written_again_under_another_name_is_a_rename() {
    // What a `git pull` of a renamed note does: the same text, a new time.
    let changes = replaced("rewritten", ("A.md", "text"), ("B.md", "text"), 2_000);
    assert_eq!(renames(&changes), [("A.md", "B.md")]);
}

#[test]
fn a_moved_empty_note_and_a_moved_attachment_are_renames() {
    for (name, text) in [("empty.md", ""), ("pic.png", "bytes")] {
        let (root, mut conn) = setup("moved");
        write(&root, name, text);
        run(&mut conn, &root);
        let new = format!("dir/{name}");
        fs::create_dir_all(root.join("dir")).unwrap();
        fs::rename(root.join(name), root.join(&new)).unwrap();
        let changes = events(&root, &conn, &[name, &new]);
        assert_eq!(renames(&changes), [(name, new.as_str())]);
        assert_eq!(changes.len(), 1);
    }
}

#[test]
fn files_of_one_size_moved_together_are_each_a_rename() {
    let (root, mut conn) = setup("moved-together");
    write(&root, "a.md", "one");
    write(&root, "b.md", "two");
    run(&mut conn, &root);
    fs::rename(root.join("a.md"), root.join("x.md")).unwrap();
    fs::rename(root.join("b.md"), root.join("y.md")).unwrap();
    let changes = events(&root, &conn, &["a.md", "b.md", "x.md", "y.md"]);
    assert_eq!(renames(&changes), [("a.md", "x.md"), ("b.md", "y.md")]);
}

#[test]
fn a_move_that_could_be_of_either_of_two_equal_notes_is_no_rename() {
    for (name, before, after) in [
        ("two-old", vec!["a.md", "b.md"], vec!["x.md"]),
        ("two-new", vec!["a.md"], vec!["x.md", "y.md"]),
    ] {
        let (root, mut conn) = setup(name);
        for rel in &before {
            write(&root, rel, "same");
        }
        run(&mut conn, &root);
        for rel in &before {
            fs::remove_file(root.join(rel)).unwrap();
        }
        for rel in &after {
            write(&root, rel, "same");
        }
        let changes = events(&root, &conn, &[before.clone(), after.clone()].concat());
        assert!(renames(&changes).is_empty(), "{name}");
        assert_eq!(changes.len(), before.len() + after.len(), "{name}");
    }
}

#[test]
fn a_removed_folder_removes_its_files() {
    let (root, mut conn) = setup("rmdir");
    write(&root, "d/a.md", "a");
    write(&root, "d/b.md", "bb");
    run(&mut conn, &root);
    fs::remove_dir_all(root.join("d")).unwrap();
    let changes = events(&root, &conn, &["d"]);
    assert_eq!(
        kinds(&changes),
        [
            ("d/a.md", ChangeKind::Remove),
            ("d/b.md", ChangeKind::Remove)
        ]
    );
}

#[test]
fn an_empty_folder_is_created_and_removed() {
    let (root, conn) = setup("emptydir");
    fs::create_dir_all(root.join("fresh")).unwrap();
    let changes = events(&root, &conn, &["fresh"]);
    assert_eq!(kinds(&changes), [("fresh", ChangeKind::Create)]);
    fs::remove_dir(root.join("fresh")).unwrap();
    let changes = events(&root, &conn, &["fresh"]);
    assert_eq!(kinds(&changes), [("fresh", ChangeKind::Remove)]);
}

#[test]
fn the_temp_file_of_an_own_write_is_no_change() {
    let (root, conn) = setup("owntmp");
    write(&root, "a.md", "one");
    write(&root, ".a.md.nixe-tmp", "two");
    assert_eq!(
        kinds(&events(&root, &conn, &[".a.md.nixe-tmp"])),
        Vec::<(&str, ChangeKind)>::new()
    );
}

#[test]
fn applies_changes_to_the_index_like_a_full_scan() {
    let (root, mut conn) = setup("apply");
    write(&root, "a.md", "see [[b]]");
    write(&root, "b.md", "# B");
    run(&mut conn, &root);
    assert_eq!(read::backlinks(&conn, "b.md").unwrap().len(), 1);

    // modify, create and remove at once
    write(&root, "a.md", "see [[c]] #tag");
    write(&root, "c.md", "# C note");
    fs::remove_file(root.join("b.md")).unwrap();
    let changes = events(&root, &conn, &["a.md", "c.md", "b.md"]);
    let summary = apply_changes(&mut conn, &root, &changes).unwrap();
    assert_eq!(summary.extracted, 2);
    assert_eq!(summary.removed, 1);
    assert!(read::note_meta(&conn, "b.md").unwrap().is_none());
    assert_eq!(read::backlinks(&conn, "c.md").unwrap()[0].source, "a.md");
    assert_eq!(
        read::note_meta(&conn, "a.md").unwrap().unwrap().tags,
        ["tag"]
    );

    // a full scan finds nothing left to do
    assert_eq!(run(&mut conn, &root), ScanSummary::default());
}

#[test]
fn a_rename_moves_the_row_and_keeps_links_resolved() {
    let (root, mut conn) = setup("move");
    write(&root, "a.md", "link to [[note]]");
    write(&root, "note.md", "body text");
    run(&mut conn, &root);
    fs::create_dir_all(root.join("sub")).unwrap();
    fs::rename(root.join("note.md"), root.join("sub/note.md")).unwrap();
    let changes = events(&root, &conn, &["note.md", "sub/note.md"]);
    apply_changes(&mut conn, &root, &changes).unwrap();
    assert!(read::note_meta(&conn, "note.md").unwrap().is_none());
    assert!(read::note_meta(&conn, "sub/note.md").unwrap().is_some());
    assert_eq!(read::backlinks(&conn, "sub/note.md").unwrap().len(), 1);
    assert_eq!(run(&mut conn, &root), ScanSummary::default());
}

/// Maps and applies the batch of `rels`; returns the summary and how often the vault was walked.
fn follow(conn: &mut Connection, root: &Path, rels: &[&str]) -> (ScanSummary, usize) {
    let before = WALKS.with(|n| n.get());
    let changes = events(root, conn, rels);
    let summary = apply_changes(conn, root, &changes).unwrap();
    (summary, WALKS.with(|n| n.get()) - before)
}

fn resolved(conn: &Connection, source: &str) -> Vec<Option<String>> {
    conn.prepare(
        "SELECT l.resolved FROM links l JOIN notes n ON n.id = l.source_id
         WHERE n.path = ?1 ORDER BY l.id",
    )
    .unwrap()
    .query_map([source], |r| r.get(0))
    .unwrap()
    .map(Result::unwrap)
    .collect()
}

#[test]
fn a_batch_of_modified_notes_does_not_walk_the_vault() {
    let (root, mut conn) = setup("no-walk");
    write(&root, "a.md", "one");
    write(&root, "other/b.md", "two");
    write(&root, "other/pic.png", "bytes");
    run(&mut conn, &root);
    write(&root, "a.md", "see [[b]] ![[pic.png]] [[missing]]");
    let (summary, walks) = follow(&mut conn, &root, &["a.md"]);
    assert_eq!((summary.extracted, summary.removed, walks), (1, 0, 0));
    assert_eq!(
        resolved(&conn, "a.md"),
        [
            Some("other/b.md".into()),
            Some("other/pic.png".into()),
            None
        ]
    );
    assert_eq!(run(&mut conn, &root), ScanSummary::default());
}

#[test]
fn a_batch_that_changes_the_set_of_files_walks_the_vault() {
    let (root, mut conn) = setup("walk");
    write(&root, "a.md", "see [[b]]");
    run(&mut conn, &root);
    write(&root, "b.md", "b");
    assert_eq!(follow(&mut conn, &root, &["b.md"]).1, 1);
    assert_eq!(resolved(&conn, "a.md"), [Some("b.md".into())]);
    fs::remove_file(root.join("b.md")).unwrap();
    assert_eq!(follow(&mut conn, &root, &["b.md"]).1, 1);
    assert_eq!(resolved(&conn, "a.md"), [None]);
}

#[test]
fn an_ignored_file_is_not_indexed_and_costs_no_walk() {
    let (root, mut conn) = setup("ignored-batch");
    write(&root, ".gitignore", "secret.md\nbuild/\n");
    write(&root, "a.md", "see [[secret]]");
    run(&mut conn, &root);
    for text in ["created", "modified"] {
        write(&root, "secret.md", text);
        write(&root, "build/out.md", text);
        let (summary, walks) = follow(&mut conn, &root, &["secret.md", "build/out.md"]);
        assert_eq!((summary, walks), (ScanSummary::default(), 0), "{text}");
        assert!(read::note_meta(&conn, "secret.md").unwrap().is_none());
        assert!(read::note_meta(&conn, "build/out.md").unwrap().is_none());
    }
    fs::remove_file(root.join("secret.md")).unwrap();
    assert_eq!(follow(&mut conn, &root, &["secret.md"]).1, 0);
    assert_eq!(resolved(&conn, "a.md"), [None]);
}

#[test]
fn a_changed_gitignore_drops_and_adds_the_files_it_names() {
    let (root, mut conn) = setup("rules");
    write(&root, ".gitignore", "old.md\n");
    write(&root, "a.md", "see [[old]] [[new]]");
    write(&root, "old.md", "o");
    write(&root, "new.md", "n");
    run(&mut conn, &root);
    write(&root, ".gitignore", "new.md\n");
    follow(&mut conn, &root, &[".gitignore"]);
    assert!(read::note_meta(&conn, "new.md").unwrap().is_none());
    assert!(read::note_meta(&conn, "old.md").unwrap().is_some());
    assert_eq!(resolved(&conn, "a.md"), [Some("old.md".into()), None]);
    // A later save resolves the same from the index.
    write(&root, "a.md", "now [[old]] [[new]]");
    assert_eq!(follow(&mut conn, &root, &["a.md"]).1, 0);
    assert_eq!(resolved(&conn, "a.md"), [Some("old.md".into()), None]);
}

#[test]
fn a_renamed_gitignore_takes_its_rules_along() {
    let (root, mut conn) = setup("rules-renamed");
    write(&root, ".gitignore", "old.md\n");
    write(&root, "a.md", "see [[old]]");
    write(&root, "old.md", "o");
    run(&mut conn, &root);
    fs::rename(root.join(".gitignore"), root.join("rules.bak")).unwrap();
    let changes = events(&root, &conn, &[".gitignore", "rules.bak"]);
    assert_eq!(renames(&changes), [(".gitignore", "rules.bak")]);
    apply_changes(&mut conn, &root, &changes).unwrap();
    assert!(read::note_meta(&conn, "old.md").unwrap().is_some());
    assert_eq!(resolved(&conn, "a.md"), [Some("old.md".into())]);
    assert_eq!(run(&mut conn, &root), ScanSummary::default());
}

#[cfg(unix)]
#[test]
fn a_note_that_cannot_be_read_any_more_is_dropped() {
    use std::os::unix::fs::PermissionsExt;
    let (root, mut conn) = setup("unreadable");
    write(&root, "a.md", "see [[b]]");
    write(&root, "b.md", "b");
    run(&mut conn, &root);
    let mode = |m| fs::set_permissions(root.join("b.md"), fs::Permissions::from_mode(m)).unwrap();
    mode(0o000);
    let unreadable = fs::read(root.join("b.md")).is_err();
    let (summary, walks) = follow(&mut conn, &root, &["b.md"]);
    mode(0o644);
    // Root reads it all the same.
    if unreadable {
        assert_eq!((summary.removed, walks), (1, 0));
        assert!(read::note_meta(&conn, "b.md").unwrap().is_none());
        // The file is still there, so it stays the target, as after a walk.
        assert_eq!(resolved(&conn, "a.md"), [Some("b.md".into())]);
    }
}
