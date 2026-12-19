//! The search over titles and aliases next to the bodies.

use rusqlite::Connection;

use super::search::search;
use super::tests::{run, setup, write};

fn paths(conn: &Connection, query: &str) -> Vec<String> {
    search(conn, query)
        .unwrap()
        .into_iter()
        .map(|h| h.path)
        .collect()
}

#[test]
fn finds_a_note_by_its_title_alone() {
    let (root, mut conn) = setup("s-title");
    write(&root, "dir/Zeppelin.md", "nothing about airships");
    run(&mut conn, &root);
    let hits = search(&conn, "zepp").unwrap();
    assert_eq!(hits.len(), 1);
    assert_eq!(hits[0].path, "dir/Zeppelin.md");
    // No body line matches, so there is no snippet.
    assert_eq!((hits[0].matches, hits[0].snippets.len()), (0, 0));
    // The folder is not part of the title.
    assert!(paths(&conn, "dir").is_empty());
}

#[test]
fn finds_a_note_by_an_alias_alone() {
    let (root, mut conn) = setup("s-alias");
    // The YAML escape keeps the alias itself out of the text of the note.
    write(&root, "a.md", "---\naliases: [\"Zeppe\\u006Cin\"]\n---\n");
    write(&root, "b.md", "airship");
    run(&mut conn, &root);
    assert_eq!(paths(&conn, "zeppelin"), ["a.md"]);
}

#[test]
fn title_and_alias_hits_rank_above_body_hits() {
    let (root, mut conn) = setup("s-rank");
    // Named so that neither path order nor document length gives the result away.
    let repeated = "zeppelin ".repeat(5);
    let filler = "filler ".repeat(100);
    write(&root, "a.md", &repeated);
    write(
        &root,
        "b.md",
        &format!("---\naliases: [Zeppelin]\n---\n{filler}"),
    );
    write(&root, "Zeppelin.md", &filler);
    for i in 0..10 {
        write(&root, &format!("other{i}.md"), "unrelated");
    }
    run(&mut conn, &root);
    assert_eq!(paths(&conn, "zeppelin"), ["Zeppelin.md", "b.md", "a.md"]);
}

#[test]
fn a_highlight_file_is_not_found_by_its_own_name() {
    let (root, mut conn) = setup("s-highlight-name");
    write(&root, ".nixe/highlights/zeppelin.md", "a quote");
    run(&mut conn, &root);
    assert!(paths(&conn, "zeppelin").is_empty());
    assert_eq!(paths(&conn, "quote"), [".nixe/highlights/zeppelin.md"]);
}
