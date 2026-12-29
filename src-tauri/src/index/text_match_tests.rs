//! `line:` and `section:`: the matcher on a piece of text, and the search that narrows and reads.

use std::cell::Cell;
use std::time::Instant;

use super::query::{parse_query, Expr, Leaf, Scope, Term};
use super::search::{search, search_until, SearchError, Stop, BODIES_READ};
use super::tests::{run, setup, write};
use super::text_match::{holds, matches};

/// The expression inside `line:(…)`.
fn inner(query: &str) -> Expr {
    match parse_query(&format!("line:({query})")) {
        Expr::All(mut parts) => match parts.remove(0) {
            Expr::Leaf(Leaf::Scoped { inner, .. }) => *inner,
            other => panic!("{other:?}"),
        },
        other => panic!("{other:?}"),
    }
}

#[test]
fn terms_or_minus_and_groups_apply_to_a_piece() {
    let holds_line = |query: &str, line: &str| matches(&inner(query), &[line]);
    assert!(holds_line("mix flour", "Mix the flour."));
    assert!(!holds_line("mix flour", "mix the water"));
    assert!(holds_line("a OR b", "only b"));
    assert!(holds_line("a -b", "a alone"));
    assert!(!holds_line("a -b", "a and b"));
    assert!(holds_line("(a OR b) -(c d)", "b c"));
    assert!(!holds_line("(a OR b) -(c d)", "b c d"));
    assert!(holds_line("tag:x", "the tag x"));
    assert!(!holds_line("tag:x", "#x"));
    assert!(holds_line("[status]", "status quo"));
    assert!(!holds_line("-a", ""));
}

#[test]
fn words_are_compared_as_the_index_does() {
    let holds_line = |query: &str, line: &str| matches(&inner(query), &[line]);
    assert!(holds_line("uber", "alles ÜBER"));
    assert!(holds_line("über", "u\u{308}ber uns"));
    assert!(holds_line("foo-bar", "the foo bar"));
    assert!(holds_line("foo", "foobar"));
    assert!(!holds_line("bar", "foobar"));
    assert!(holds_line("\"the foo\"", "The  Foo."));
    assert!(!holds_line("\"the fo\"", "the foo"));
}

#[test]
fn a_phrase_may_cross_the_lines_of_a_section() {
    assert!(holds(Scope::Section, &inner("\"one two\""), "# H one\ntwo"));
    assert!(!holds(Scope::Line, &inner("\"one two\""), "# H one\ntwo"));
}

fn paths(conn: &rusqlite::Connection, query: &str) -> Vec<String> {
    let mut found: Vec<String> = search(conn, query)
        .unwrap()
        .into_iter()
        .map(|h| h.path)
        .collect();
    found.sort();
    found
}

#[test]
fn the_hit_shows_the_lines_of_the_scope() {
    let (root, mut conn) = setup("s-scope-lines");
    write(
        &root,
        "a.md",
        "dog alone\n# Pets\nthe dog\nand the cat\n# Other\ncat alone\ndog cat fish",
    );
    run(&mut conn, &root);
    let shown = |query: &str| {
        let hit = search(&conn, query).unwrap().remove(0);
        let lines: Vec<(usize, String)> =
            hit.snippets.into_iter().map(|s| (s.line, s.text)).collect();
        (hit.matches, lines)
    };
    let line = |n: usize, text: &str| (n, text.replace('<', "\u{1}").replace('>', "\u{2}"));
    assert_eq!(
        shown("line:(dog cat)"),
        (1, vec![line(7, "<dog> <cat> fish")])
    );
    assert_eq!(
        shown("section:(the cat)"),
        (2, vec![line(3, "<the> dog"), line(4, "and <the> <cat>")])
    );
    // A plain term beside the scope is shown wherever it stands.
    assert_eq!(
        shown("line:(dog cat) pets"),
        (2, vec![line(2, "# <Pets>"), line(7, "<dog> <cat> fish")])
    );
    assert_eq!(shown("line:(fish -cat) OR alone").0, 2);
    assert_eq!(shown("alone -line:(dog fish cow)").0, 2);
}

#[test]
fn only_notes_with_all_the_words_are_read() {
    let (root, mut conn) = setup("s-scope-reads");
    write(&root, "both.md", "a\nb");
    write(&root, "one.md", "a");
    write(&root, "other.md", "b");
    write(&root, "none.md", "c");
    run(&mut conn, &root);
    let read = |query: &str| {
        BODIES_READ.set(0);
        assert!(search(&conn, query).unwrap().is_empty(), "{query}");
        BODIES_READ.get()
    };
    assert_eq!(read("line:(a b)"), 1);
    assert_eq!(read("c line:a"), 0);
    // What is excluded does not narrow.
    assert_eq!(read("line:(c -c)"), 1);
}

#[test]
fn a_search_that_reads_the_notes_stops_between_two() {
    let (root, mut conn) = setup("s-scope-stop");
    write(&root, "a.md", "x");
    write(&root, "b.md", "x");
    run(&mut conn, &root);
    // The clock passes the limit after the leaf and the first note were checked.
    let calls = Cell::new(0);
    let start = Instant::now();
    let stop = Stop::limited_by(move || {
        calls.set(calls.get() + 1);
        if calls.get() > 3 {
            start + super::search_run::LIMIT * 2
        } else {
            start
        }
    });
    BODIES_READ.set(0);
    let ended = search_until(&conn, "line:x", &stop);
    assert!(matches!(ended, Err(SearchError::TooLong)), "{ended:?}");
    assert_eq!(BODIES_READ.get(), 1);
}

#[test]
fn a_scope_that_only_excludes_finds_nothing() {
    let (root, mut conn) = setup("s-scope-only");
    write(&root, "a.md", "a\nb");
    run(&mut conn, &root);
    for query in ["line:(-a)", "section:(-z)", "b OR line:(-a)"] {
        assert!(paths(&conn, query).is_empty(), "{query}");
    }
    assert_eq!(paths(&conn, "b line:(-a)"), ["a.md"]);
}

#[test]
fn line_and_section_lead_a_word_or_a_group() {
    let text = |fts: &str, highlight: &str| {
        Expr::Leaf(Leaf::Text(Term {
            fts: fts.into(),
            highlight: highlight.into(),
            ignored: false,
        }))
    };
    let scoped = |scope, inner| {
        Expr::Leaf(Leaf::Scoped {
            scope,
            inner: Box::new(inner),
        })
    };
    assert_eq!(
        parse_query("line:tag:x"),
        Expr::All(vec![scoped(Scope::Line, text("\"tag:x\"*", "tag:x"))])
    );
    assert_eq!(
        parse_query("-section:\"a b\""),
        Expr::All(vec![Expr::Not(Box::new(scoped(
            Scope::Section,
            text("\"a b\"", "a b")
        )))])
    );
    // Before a blank, the end and the `)` of a group they are words.
    for query in ["line:", "(line:)", "a line: b"] {
        assert!(
            parse_query(query)
                .terms()
                .iter()
                .any(|t| t.highlight == "line:"),
            "{query}"
        );
    }
    // Nothing to look for says nothing.
    for query in ["line:()", "line:\"\"", "line:!!!", "section:("] {
        assert_eq!(parse_query(query), Expr::All(Vec::new()), "{query}");
    }
}
