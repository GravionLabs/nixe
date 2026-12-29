//! `/regular expressions/` in the search: what is one, what it finds and shows, and when it ends.

use std::cell::Cell;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::time::Instant;

use rusqlite::Connection;

use super::query::{parse_query, Expr, Leaf};
use super::search::{
    matching_notes, search, search_roots, search_until, SearchError, SearchRoot, Stop, BODIES_READ,
};
use super::search_run::{Searches, LIMIT};
use super::tests::{run, setup, write, Vault};
use super::text_match::matches;

/// The expressions `query` looks for, as typed.
fn patterns(query: &str) -> Vec<String> {
    let q = parse_query(query);
    let found = format!("{q:?}");
    found
        .split("source: ")
        .skip(1)
        .map(|rest| rest.split(", compiled").next().unwrap().to_string())
        .collect()
}

#[test]
fn a_term_between_two_slashes_is_an_expression() {
    for (query, expected) in [
        (r"/\d{4}/", &[r#""\\d{4}""#][..]),
        (r#"/a b "c" (d)/"#, &[r#""a b \"c\" (d)""#]),
        (r"/a\/b/", &[r#""a\\/b""#]),
        (r"/a\\/", &[r#""a\\\\""#]),
        ("-/x/", &[r#""x""#]),
        ("line:/a/", &[r#""a""#]),
        ("(/a/) b", &[r#""a""#]),
        ("x /a/) y", &[r#""a""#]),
        ("/a/ OR /b/", &[r#""a""#, r#""b""#]),
        ("/OR/", &[r#""OR""#]),
    ] {
        assert_eq!(patterns(query), expected, "{query}");
    }
}

#[test]
fn any_other_slash_stays_text() {
    for query in [
        "/usr/bin/",
        "1/2",
        "and/or",
        "/open",
        "a/b/",
        r"/open\/",
        "\"/a/\"",
        "path:/a/",
        "tag:/a/",
        "/a/b",
    ] {
        assert_eq!(patterns(query), [""; 0], "{query}");
    }
}

#[test]
fn expressions_are_asked_after_all_other_parts() {
    let Expr::All(parts) = parse_query("/x/ tag:#a -draft word") else {
        panic!("a query asks for all of its parts");
    };
    assert!(matches!(parts.last(), Some(Expr::Leaf(Leaf::Regex(_)))));
}

fn notes(name: &str, notes: &[(&str, &str)]) -> (Vault, Connection) {
    let (root, mut conn) = setup(name);
    for (path, text) in notes {
        write(&root, path, text);
    }
    run(&mut conn, &root);
    (root, conn)
}

fn paths(conn: &Connection, query: &str) -> Vec<String> {
    let mut found: Vec<String> = search(conn, query)
        .unwrap()
        .into_iter()
        .map(|h| h.path)
        .collect();
    found.sort();
    found
}

#[test]
fn an_expression_is_asked_of_the_text_with_line_bounds_and_without_case() {
    let (_root, conn) = notes(
        "r-flags",
        &[
            ("a.md", "---\nauthor: Zed\n---\nColor\r\nsecond line\r\n"),
            ("b.md", "the colour"),
            ("colr.md", "nothing"),
        ],
    );
    for (query, expected) in [
        ("/colou?r/", &["a.md", "b.md"][..]),
        ("/author: zed/", &["a.md"]),
        ("/(?-i)color/", &[]),
        ("/(?-i)Color/", &["a.md"]),
        ("/^color$/", &["a.md"]),
        ("/colr/", &[]),
        ("the -/color/", &["b.md"]),
        ("-/color/", &[]),
        ("/color/ OR nothing", &["a.md", "colr.md"]),
        ("(/colou?r/ file:b)", &["b.md"]),
        ("line:(/^col/ second)", &[]),
        ("line:(/^sec/ line)", &["a.md"]),
        ("section:/zed/", &[]),
        ("section:/line$/", &["a.md"]),
    ] {
        assert_eq!(paths(&conn, query), expected, "{query}");
    }
}

#[test]
fn an_expression_in_a_task_or_a_line_needs_no_word() {
    let (_root, conn) = notes("r-wordless", &[("a.md", "- [ ] ???\n***")]);
    assert_eq!(paths(&conn, r"task-todo:/^\?+$/"), ["a.md"]);
    assert_eq!(paths(&conn, r"line:/^\*+$/"), ["a.md"]);
    assert!(!matches(&parse_query("-/x/"), &["***"]));
}

/// The number of matching lines and the snippets of the first hit.
fn shown(conn: &Connection, query: &str) -> (usize, Vec<(usize, String)>) {
    let hit = search(conn, query).unwrap().remove(0);
    let lines = hit.snippets.into_iter().map(|s| (s.line, s.text)).collect();
    (hit.matches, lines)
}

#[test]
fn the_hit_shows_where_the_matches_start() {
    let (_root, conn) = notes(
        "r-hits",
        &[("a.md", "Über ab ab\r\nmid\r\nstart\r\nend\n- [ ] ab task")],
    );
    let marked = |s: &str| s.replace('<', "\u{1}").replace('>', "\u{2}");
    assert_eq!(
        shown(&conn, "/ab/"),
        (
            2,
            vec![
                (1, marked("Über <ab> <ab>")),
                (5, marked("- [ ] <ab> task"))
            ]
        )
    );
    // A match over two lines is marked to the end of the first one.
    assert_eq!(
        shown(&conn, r"/art\s+end/"),
        (1, vec![(3, marked("st<art>"))])
    );
    assert_eq!(
        shown(&conn, r"/\nmid/"),
        (1, vec![(1, "Über ab ab".into())])
    );
    assert_eq!(shown(&conn, "/x*/"), (0, vec![]));
    assert_eq!(
        shown(&conn, "section:/^mid/"),
        (1, vec![(2, marked("<mid>"))])
    );
    assert_eq!(
        shown(&conn, "task:/^ab/"),
        (1, vec![(5, marked("- [ ] <ab> task"))])
    );
}

#[test]
fn a_long_match_is_shortened() {
    let long = format!("a{}z", "b".repeat(5000));
    let (_root, conn) = notes("r-long", &[("a.md", &long)]);
    let (_, lines) = shown(&conn, "/a.*z/");
    assert!(lines[0].1.chars().count() < 300, "{}", lines[0].1.len());
}

fn invalid(result: Result<impl std::fmt::Debug, SearchError>) -> String {
    match result {
        Err(SearchError::Invalid(reason)) => reason,
        other => panic!("{other:?}"),
    }
}

#[test]
fn an_invalid_expression_is_an_error_before_any_note_is_read() {
    let (_root, conn) = notes("r-invalid", &[("a.md", "a(")]);
    BODIES_READ.with(|n| n.set(0));
    for (query, reason) in [
        ("/a(/", "unclosed group"),
        (r"/(a)\1/", "backreferences are not supported"),
        ("/a(?=b)/", "look-around"),
        ("/a{1000}{1000}/", "size limit"),
        ("a /a(/", "unclosed group"),
        ("-/a(/", "unclosed group"),
        ("/a/ OR line:/a(/", "unclosed group"),
    ] {
        let found = invalid(search(&conn, query));
        assert!(found.contains(reason), "{query}: {found}");
        assert!(!found.contains('\n'), "{found}");
    }
    let roots = [SearchRoot {
        name: "w",
        path: "/w",
        conn: &conn,
    }];
    invalid(search_roots(&roots, "root:other /a(/"));
    invalid(matching_notes(&roots, "/a(/"));
    assert_eq!(BODIES_READ.with(Cell::get), 0);
    assert_eq!(paths(&conn, "/a/"), ["a.md"]);
}

#[test]
fn only_the_notes_the_other_terms_leave_over_are_read() {
    let (_root, conn) = notes(
        "r-reads",
        &[("a.md", "rareword x"), ("b.md", "x"), ("c.md", "x #t")],
    );
    let roots = [SearchRoot {
        name: "w",
        path: "/w",
        conn: &conn,
    }];
    for query in ["rareword /x/", "/x/ rareword", "/x/ tag:#t"] {
        BODIES_READ.with(|n| n.set(0));
        assert_eq!(matching_notes(&roots, query).unwrap().len(), 1);
        assert_eq!(BODIES_READ.with(Cell::get), 1, "{query}");
    }
}

/// A clock that runs `then` when it is read after the first note: at the start, at the leaf and
/// before the first note it is read once each.
fn after_first_note(then: impl Fn(Instant) -> Instant + Send) -> impl Fn() -> Instant + Send {
    let start = Instant::now();
    let reads = AtomicUsize::new(0);
    move || match reads.fetch_add(1, Ordering::SeqCst) {
        0..3 => start,
        _ => then(start),
    }
}

#[test]
fn the_limit_and_a_newer_search_end_an_expression_between_two_notes() {
    let (_root, conn) = notes("r-stop", &[("a.md", "x"), ("b.md", "x")]);

    BODIES_READ.with(|n| n.set(0));
    let late = Stop::limited_by(after_first_note(|start| start + LIMIT));
    let ended = search_until(&conn, "/x/", &late);
    assert!(matches!(ended, Err(SearchError::TooLong)));
    assert_eq!(BODIES_READ.with(Cell::get), 1);

    BODIES_READ.with(|n| n.set(0));
    let searches = Searches::default();
    let typing = searches.clone();
    let stop = searches.next_by(after_first_note(move |start| {
        typing.next();
        start
    }));
    let ended = search_until(&conn, "/x/", &stop);
    assert!(matches!(ended, Err(SearchError::Stopped)));
    assert_eq!(BODIES_READ.with(Cell::get), 1);
}
