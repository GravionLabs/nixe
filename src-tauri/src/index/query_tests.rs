//! `OR`, the leading minus and `file:` in the search query (#1946).

use rusqlite::Connection;

use super::search::{matching_notes, parse_query, search, search_roots, SearchRoot};
use super::tests::{run, setup, write, Vault};

fn vault(name: &str) -> (Vault, Connection) {
    let (root, mut conn) = setup(name);
    write(&root, "Apple.md", "apple pie #fruit/sweet");
    write(&root, "Banana.md", "banana bread #fruit");
    write(&root, "dir/Cherry.md", "cherry pie with apple juice");
    write(&root, "apple-dir/Date.md", "a date, or two");
    write(&root, "Über Äpfel.md", "nothing");
    run(&mut conn, &root);
    (root, conn)
}

fn paths(conn: &Connection, query: &str) -> Vec<String> {
    let mut paths: Vec<String> = search(conn, query)
        .unwrap()
        .into_iter()
        .map(|h| h.path)
        .collect();
    paths.sort();
    paths
}

fn fts(query: &str) -> Option<String> {
    parse_query(query).fts
}

#[test]
fn or_joins_the_two_terms_next_to_it() {
    assert_eq!(
        fts("a b OR c").as_deref(),
        Some(r#""a"* AND ("b"* OR "c"*)"#)
    );
    assert_eq!(
        fts(r#"a OR "b c" OR d e"#).as_deref(),
        Some(r#"("a"* OR "b c" OR "d"*) AND "e"*"#)
    );
    assert_eq!(parse_query("a OR b").terms, ["a", "b"]);
    let (_root, conn) = vault("q-or");
    assert_eq!(
        paths(&conn, "banana OR date"),
        ["Banana.md", "apple-dir/Date.md"]
    );
    assert_eq!(paths(&conn, "pie banana OR cherry"), ["dir/Cherry.md"]);
    assert_eq!(
        paths(&conn, r#""banana bread" OR "cherry pie""#),
        ["Banana.md", "dir/Cherry.md"]
    );
}

#[test]
fn or_is_a_plain_word_elsewhere() {
    for (query, expected) in [
        ("a or b", r#""a"* "or"* "b"*"#),
        (r#""a OR b""#, r#""a OR b""#),
        (r#"a "OR" b"#, r#""a"* "OR" "b"*"#),
        ("OR", r#""OR"*"#),
        ("OR b", r#""OR"* "b"*"#),
        ("a OR", r#""a"* "OR"*"#),
        ("tag:x OR b", r#""OR"* "b"*"#),
        ("a OR tag:x", r#""a"* "OR"*"#),
        ("a OR path:x", r#""a"* "OR"*"#),
        ("path:x OR b", r#""OR"* "b"*"#),
        ("a OR root:x", r#""a"* "OR"*"#),
        ("root:x OR b", r#""OR"* "b"*"#),
        ("a OR file:x", r#""a"* "OR"*"#),
        ("file:x OR b", r#""OR"* "b"*"#),
        ("a OR -b", r#""a"* "OR"*"#),
        ("-a OR b", r#""OR"* "b"*"#),
        ("a - OR b", r#""a"* "OR"* "b"*"#),
    ] {
        assert_eq!(fts(query).as_deref(), Some(expected), "{query}");
    }
}

#[test]
fn other_fts_syntax_is_not_interpreted() {
    for (query, expected) in [
        ("NEAR(c d)", r#""NEAR(c"* "d)"*"#),
        ("col:x", r#""col:x"*"#),
        ("a AND b", r#""a"* "AND"* "b"*"#),
        ("a NOT b", r#""a"* "NOT"* "b"*"#),
        ("(a) b*", r#""(a)"* "b*"*"#),
        ("a - b", r#""a"* "b"*"#),
    ] {
        assert_eq!(fts(query).as_deref(), Some(expected), "{query}");
    }
}

#[test]
fn no_input_breaks_the_match_expression() {
    let (_root, conn) = vault("q-junk");
    let parts = [
        "a", "OR", "-", "\"", "(", ")", "*", ":", "^", "+", "{", "}", "NEAR(", "NOT", "AND",
        "title:", "tag:", "file:", "\0", "\\", "'", ",", " ",
    ];
    for x in parts {
        for y in parts {
            for z in parts {
                for query in [
                    format!("{x}{y}{z}"),
                    format!("a {x} {y}{z}"),
                    format!("-{x}{y} a {z}"),
                ] {
                    let result = search(&conn, &query);
                    assert!(result.is_ok(), "{query:?}: {result:?}");
                }
            }
        }
    }
}

#[test]
fn a_minus_excludes() {
    let q = parse_query(r#"pie -apple -"a phrase" -tag:#Fruit -path:dir/ -file:X -root:Wiki"#);
    assert_eq!(q.not.fts.as_deref(), Some(r#""apple"* OR "a phrase""#));
    assert_eq!(q.not.tags, ["fruit"]);
    assert_eq!(q.not.paths, ["dir/"]);
    assert_eq!(q.not.files, ["x"]);
    assert_eq!(q.not.roots, ["wiki"]);
    // An excluded term is not highlighted.
    assert_eq!(q.terms, ["pie"]);

    let (_root, conn) = vault("q-minus");
    assert_eq!(paths(&conn, "pie -cherry"), ["Apple.md"]);
    assert_eq!(paths(&conn, r#"pie -"apple juice""#), ["Apple.md"]);
    assert_eq!(paths(&conn, "pie -banana -cherry"), ["Apple.md"]);
    assert_eq!(paths(&conn, "pie -tag:#fruit"), ["dir/Cherry.md"]);
    assert_eq!(paths(&conn, "pie -path:dir/"), ["Apple.md"]);
    assert_eq!(paths(&conn, "tag:fruit -tag:fruit/sweet"), ["Banana.md"]);
}

#[test]
fn a_hit_does_not_highlight_an_excluded_term() {
    let (_root, conn) = vault("q-marks");
    let hits = search(&conn, "pie -banana").unwrap();
    assert!(hits
        .iter()
        .flat_map(|h| &h.snippets)
        .all(|s| !s.text.contains("\u{1}banana")));
    let hits = search(&conn, "apple OR banana -cherry").unwrap();
    let banana = hits.iter().find(|h| h.path == "Banana.md").unwrap();
    assert_eq!(banana.snippets[0].text, "\u{1}banana\u{2} bread #fruit");
}

#[test]
fn excluded_terms_alone_find_nothing() {
    let (_root, conn) = vault("q-only");
    let roots = [SearchRoot {
        name: "Notes",
        path: "/notes",
        conn: &conn,
    }];
    for query in [
        "-apple",
        "-tag:fruit -path:dir/",
        "-file:a",
        "-root:x",
        "* -apple",
    ] {
        assert!(search(&conn, query).unwrap().is_empty(), "{query}");
        assert!(search_roots(&roots, query).unwrap().is_empty(), "{query}");
        assert!(matching_notes(&roots, query).unwrap().is_empty(), "{query}");
    }
    assert!(search(&conn, "root:notes -apple").unwrap().is_empty());
    assert!(!search_roots(&roots, "root:notes -apple")
        .unwrap()
        .is_empty());
    assert!(search_roots(&roots, "apple -root:notes")
        .unwrap()
        .is_empty());
}

#[test]
fn file_keeps_the_notes_by_their_file_name() {
    let (_root, conn) = vault("q-file");
    // The folder `apple-dir` is not part of the file name.
    assert_eq!(paths(&conn, "file:APPLE"), ["Apple.md"]);
    assert_eq!(paths(&conn, "file:ÄPFEL"), ["Über Äpfel.md"]);
    assert_eq!(paths(&conn, r#"file:"über ä""#), ["Über Äpfel.md"]);
    assert_eq!(paths(&conn, "pie file:err"), ["dir/Cherry.md"]);
    assert_eq!(paths(&conn, "pie -file:err"), ["Apple.md"]);
    assert!(paths(&conn, "pie file:banana").is_empty());
}

#[test]
fn the_limit_applies_after_the_file_filter() {
    let (root, mut conn) = setup("q-limit");
    for i in 0..60 {
        write(&root, &format!("a{i:02}.md"), "word");
    }
    write(&root, "zz.md", "word");
    run(&mut conn, &root);
    assert_eq!(paths(&conn, "word file:zz"), ["zz.md"]);
    assert_eq!(search(&conn, "word file:a").unwrap().len(), 50);
}
