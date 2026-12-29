//! `task:`, `task-todo:` and `task-done:` (#2140).

use std::cell::Cell;
use std::time::Instant;

use rusqlite::Connection;

use super::query::{Expr, Leaf};
use super::search::{parse_query, search, search_until};
use super::search_run::{SearchError, Stop, LIMIT};
use super::tests::{run, setup, write, Vault};

fn vault(name: &str) -> (Vault, Connection) {
    let (root, mut conn) = setup(name);
    write(
        &root,
        "todo.md",
        "bank\n- [ ] call the bank\n- [x] email the bank\n- [ ]",
    );
    write(&root, "done.md", "- [X] call Ann x\n\ntail");
    write(&root, "templates/t.md", "- [ ] call template");
    write(&root, "prose.md", "call the bank, task call");
    run(&mut conn, &root);
    (root, conn)
}

fn lines(conn: &Connection, query: &str) -> Vec<(String, Vec<(usize, String)>)> {
    let mut hits: Vec<_> = search(conn, query)
        .unwrap()
        .into_iter()
        .map(|h| {
            assert_eq!(h.matches, h.snippets.len(), "{query}");
            let snippets = h.snippets.into_iter().map(|s| (s.line, s.text));
            (h.path, snippets.collect())
        })
        .collect();
    hits.sort();
    hits
}

fn paths(conn: &Connection, query: &str) -> Vec<String> {
    lines(conn, query).into_iter().map(|h| h.0).collect()
}

/// The state and the words of the one task operator of `query`.
fn task(query: &str) -> (Option<bool>, Vec<String>) {
    let parsed = parse_query(query);
    let [Leaf::Task { done, inner }] = parsed.leaves()[..] else {
        panic!("{query}: {parsed:?}");
    };
    let words = inner.terms().iter().map(|t| t.highlight.clone()).collect();
    (*done, words)
}

#[test]
fn the_three_operators_lead_a_word_a_phrase_or_a_group() {
    assert_eq!(task("task:Call"), (None, vec!["call".into()]));
    assert_eq!(
        task("task-todo:\"call the bank\""),
        (Some(false), vec!["call the bank".into()])
    );
    assert_eq!(
        task("task-done:(call OR tag:x)"),
        (Some(true), vec!["call".into(), "tag:x".into()])
    );
}

#[test]
fn empty_quotes_ask_for_any_task() {
    for query in ["task:\"\"", "task:\"  \"", "task:\""] {
        let any = Expr::Leaf(Leaf::Task {
            done: None,
            inner: Box::new(Expr::All(Vec::new())),
        });
        assert_eq!(parse_query(query), Expr::All(vec![any]), "{query}");
    }
}

#[test]
fn an_operator_before_a_blank_or_the_end_is_a_word() {
    for query in ["task: milk", "task-todo:", "(task-done:)", "a-task:x"] {
        let parsed = format!("{:?}", parse_query(query));
        assert!(!parsed.contains("Task"), "{query}: {parsed}");
    }
}

#[test]
fn any_open_and_done_tasks_show_their_lines_without_a_mark() {
    let (_root, conn) = vault("q-task-any");
    let plain = |line: usize, text: &str| (line, text.to_string());
    assert_eq!(
        lines(&conn, "task:\"\""),
        [
            ("done.md".into(), vec![plain(1, "- [X] call Ann x")]),
            (
                "templates/t.md".into(),
                vec![plain(1, "- [ ] call template")]
            ),
            (
                "todo.md".into(),
                vec![
                    plain(2, "- [ ] call the bank"),
                    plain(3, "- [x] email the bank"),
                    plain(4, "- [ ]"),
                ]
            ),
        ]
    );
    assert_eq!(
        paths(&conn, "task-todo:\"\""),
        ["templates/t.md", "todo.md"]
    );
    assert_eq!(paths(&conn, "task-done:\"\""), ["done.md", "todo.md"]);
}

#[test]
fn the_hit_marks_the_terms_in_the_matching_tasks_only() {
    let (_root, conn) = vault("q-task-marks");
    assert_eq!(
        lines(&conn, "task-todo:bank"),
        [(
            "todo.md".into(),
            vec![(2, "- [ ] call the \u{1}bank\u{2}".into())]
        )]
    );
    // The mark of the checkbox is no match.
    assert_eq!(
        lines(&conn, "task-done:x"),
        [(
            "done.md".into(),
            vec![(1, "- [X] call Ann \u{1}x\u{2}".into())]
        )]
    );
}

#[test]
fn the_operators_combine_with_others_and_the_minus() {
    let (_root, conn) = vault("q-task-minus");
    assert_eq!(
        paths(&conn, "call -task-todo:\"\""),
        ["done.md", "prose.md"]
    );
    assert_eq!(paths(&conn, "-task-todo:\"\""), [] as [&str; 0]);
    assert_eq!(
        paths(&conn, "task:call path:templates/"),
        ["templates/t.md"]
    );
    assert_eq!(paths(&conn, "task:(email call)"), [] as [&str; 0]);
}

#[test]
fn a_task_search_stops_between_two_tasks() {
    // One note: the check before its hit alone stays inside the limit.
    let (root, mut conn) = setup("q-task-stop");
    write(&root, "a.md", "- [ ] x\n- [ ] x");
    run(&mut conn, &root);
    // The clock passes the limit after the leaf and the first task were checked.
    let calls = Cell::new(0);
    let start = Instant::now();
    let stop = Stop::limited_by(move || {
        calls.set(calls.get() + 1);
        if calls.get() > 3 {
            start + LIMIT * 2
        } else {
            start
        }
    });
    let ended = search_until(&conn, "task:x", &stop);
    assert!(matches!(ended, Err(SearchError::TooLong)), "{ended:?}");
}
