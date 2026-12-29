//! The rows of the Tags view: every tag and parent with its counts (#2104).

use rusqlite::Connection;

use super::search::search;
use super::tags::{tag_tree, TagTreeRow};
use super::tests::{run, setup, write, Vault};

fn vault(name: &str, notes: &[(&str, &str)]) -> (Vault, Connection) {
    let (root, mut conn) = setup(name);
    for (path, text) in notes {
        write(&root, path, text);
    }
    run(&mut conn, &root);
    (root, conn)
}

fn row(tag: &str, count: usize, total: usize) -> TagTreeRow {
    TagTreeRow {
        tag: tag.to_string(),
        count,
        total,
    }
}

#[test]
fn parents_nobody_writes_are_rows_with_no_notes_of_their_own() {
    let (_root, conn) = vault(
        "tag-tree-parents",
        &[("a.md", "#work/next"), ("b.md", "#area/home/garden")],
    );
    assert_eq!(
        tag_tree(&conn).unwrap(),
        [
            row("area", 0, 1),
            row("area/home", 0, 1),
            row("area/home/garden", 1, 1),
            row("work", 0, 1),
            row("work/next", 1, 1),
        ]
    );
}

#[test]
fn a_note_counts_once_in_the_total_of_a_branch() {
    let (_root, conn) = vault(
        "tag-tree-once",
        &[("a.md", "#work #work/next #work/later #Work")],
    );
    assert_eq!(
        tag_tree(&conn).unwrap(),
        [
            row("Work", 1, 1),
            row("work/later", 1, 1),
            row("work/next", 1, 1),
        ]
    );
}

#[test]
fn the_total_of_a_tag_is_what_the_search_finds_for_it() {
    let (_root, conn) = vault(
        "tag-tree-search",
        &[
            ("a.md", "#work"),
            ("b.md", "#Work/Next #work/next/soon"),
            ("c.md", "#work/later #workshop"),
            ("d.md", "#work-life #a_b/c #axb"),
            ("e.md", "---\ntags: [work//deep, /lead]\n---\n"),
        ],
    );
    let rows = tag_tree(&conn).unwrap();
    for row in rows.iter().filter(|r| !r.tag.starts_with('/')) {
        let found = search(&conn, &format!("tag:{}", row.tag)).unwrap();
        assert_eq!(row.total, found.len(), "tag:{}", row.tag);
    }
    let total = |tag: &str| rows.iter().find(|r| r.tag == tag).unwrap().total;
    assert_eq!(total("work"), 4);
    assert_eq!(total("workshop"), 1);
    assert!(rows.iter().all(|r| !r.tag.is_empty() && r.tag != "work/"));
}

#[test]
fn tags_that_differ_in_case_are_one_row_spelled_like_the_first_in_byte_order() {
    let (_root, conn) = vault(
        "tag-tree-case",
        &[
            ("a.md", "#work/a #ärzte/x"),
            ("b.md", "#Work/b #Ärzte/y"),
            ("c.md", "#zoo #Zoo/q"),
            ("d.md", "#zOO"),
        ],
    );
    assert_eq!(
        tag_tree(&conn).unwrap(),
        [
            // `W` sorts before `w`.
            row("Work", 0, 2),
            row("work/a", 1, 1),
            row("Work/b", 1, 1),
            // A written parent keeps its own spelling, whatever a child writes.
            row("zOO", 2, 2),
            row("Zoo/q", 1, 1),
            row("Ärzte", 0, 2),
            row("ärzte/x", 1, 1),
            row("Ärzte/y", 1, 1),
        ]
    );
}

#[test]
fn highlight_files_do_not_count_and_no_tags_is_an_empty_list() {
    let (_root, conn) = vault(
        "tag-tree-empty",
        &[("a.md", "no tag"), (".nixe/highlights/a.md", "#work/next")],
    );
    assert_eq!(tag_tree(&conn).unwrap(), []);

    // An older index wrote tags for highlight files.
    let inserted = conn
        .execute(
            "INSERT INTO tags SELECT id, 'old', 'old' FROM notes WHERE path = ?1",
            [".nixe/highlights/a.md"],
        )
        .unwrap();
    assert_eq!(inserted, 1);
    assert_eq!(tag_tree(&conn).unwrap(), []);
}

#[test]
fn a_renamed_tag_is_listed_and_the_old_one_is_not() {
    let (root, mut conn) = vault(
        "tag-renamed",
        &[
            ("a.md", "---\ntags: [Work, home]\n---\n#work/next"),
            ("b.md", "#WORK and #job and #workshop"),
        ],
    );
    crate::vault::retag::rename_tag(&root, "work", "job", None).unwrap();
    run(&mut conn, &root);
    assert_eq!(
        tag_tree(&conn).unwrap(),
        [
            row("home", 1, 1),
            row("job", 2, 2),
            row("job/next", 1, 1),
            row("workshop", 1, 1),
        ]
    );
}
