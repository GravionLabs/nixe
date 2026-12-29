use std::fs;

use rusqlite::Connection;
use serde_json::{json, Value};

use super::super::*;
use super::query_now;
use crate::{index, test_dir::TestDir};

/// Three books that are read, one that is not, and one with values of other types.
fn books() -> (TestDir, Connection) {
    let dir = TestDir::new("nixe-bases-summary-");
    let vault = dir.join("vault");
    fs::create_dir_all(&vault).unwrap();
    for (name, frontmatter) in [
        ("a", "state: read\nprice: 10\ndone: true\nday: 2026-01-02\n"),
        (
            "b",
            "state: read\nprice: 20\ndone: false\nday: 2026-01-05\n",
        ),
        ("c", "state: read\nprice: many\nday: soon\n"),
        ("d", "state: open\nprice: 60\ndone: true\n"),
    ] {
        fs::write(
            vault.join(format!("{name}.md")),
            format!("---\n{frontmatter}---\n"),
        )
        .unwrap();
    }
    let mut conn = index::open(&dir.join("index.sqlite")).unwrap();
    index::scan(&mut conn, &vault, |_| {}).unwrap();
    (dir, conn)
}

fn view(conn: &Connection, keys: &str) -> Result<BaseResult, String> {
    let source = format!(
        "formulas:\n  double: price * 2\n  broken: price.round()\nviews:\n  - type: table\n{keys}"
    );
    query_now(conn, &source, None)
}

/// `[name, value]` per column, `null` for one without a summary.
fn shown(summaries: &Option<Vec<Option<BaseSummary>>>) -> Value {
    let columns = summaries.as_ref().unwrap().iter();
    columns
        .map(|c| c.as_ref().map(|s| json!([s.name, s.value.value])))
        .map(Value::from)
        .collect()
}

#[test]
fn a_summary_stands_at_the_column_of_its_property_with_or_without_note() {
    let (_dir, conn) = books();
    let result = view(
        &conn,
        "    order: [file.name, note.price, done, day, formula.double]\n    \
         summaries: { price: Sum, note.done: Checked, day: Latest, formula.double: Max, \
         file.name: Unique, state: Filled }\n",
    )
    .unwrap();
    assert_eq!(
        shown(&result.summaries),
        json!([
            ["Unique", 4],
            ["Sum", 90],
            ["Checked", 2],
            ["Latest", "2026-01-05"],
            ["Max", 120]
        ])
    );
    assert!(result.unsupported.is_empty(), "{:?}", result.unsupported);
}

#[test]
fn summaries_are_over_the_shown_rows_and_those_of_each_group() {
    let (_dir, conn) = books();
    let result = view(
        &conn,
        "    order: [file.name, price]\n    summaries: { price: Sum }\n    \
         filters: file.basename != \"a\"\n    groupBy: { property: state }\n    \
         groupOrder: [read, later]\n    limit: 1\n",
    )
    .unwrap();
    // The filter drops `a`, `groupOrder` drops `d`, `limit` keeps `b`.
    assert_eq!(shown(&result.summaries), json!([null, ["Sum", 20]]));
    let groups = result.grouping.unwrap().groups;
    assert_eq!(shown(&groups[0].summaries), json!([null, ["Sum", 20]]));
    assert_eq!(shown(&groups[1].summaries), json!([null, ["Sum", null]]));
}

#[test]
fn each_group_is_summed_over_its_own_rows() {
    let (_dir, conn) = books();
    let result = view(
        &conn,
        "    order: [price]\n    summaries: { price: Sum }\n    groupBy: { property: state }\n",
    )
    .unwrap();
    assert_eq!(shown(&result.summaries), json!([["Sum", 90]]));
    let groups = result.grouping.unwrap().groups;
    assert_eq!(shown(&groups[0].summaries), json!([["Sum", 60]]));
    assert_eq!(shown(&groups[1].summaries), json!([["Sum", 30]]));
}

#[test]
fn a_formula_that_fails_in_a_row_fails_the_summary() {
    let (_dir, conn) = books();
    let result = view(
        &conn,
        "    order: [formula.broken]\n    summaries: { formula.broken: Sum }\n",
    )
    .unwrap();
    let summary = result.summaries.unwrap()[0].clone().unwrap();
    assert_eq!(summary.value.kind.as_deref(), Some("error"));
    assert_eq!(summary.value.value, result.rows[2].cells[0].value);
}

#[test]
fn an_unknown_name_is_named_and_a_property_without_a_column_ignored() {
    let (_dir, conn) = books();
    let result = view(
        &conn,
        "    order: [price, done]\n    \
         summaries: { price: Mode, done: Checked, nothing: Other, file.nope: Sum }\n",
    )
    .unwrap();
    assert_eq!(result.unsupported, ["summary Mode of price"]);
    assert_eq!(shown(&result.summaries), json!([null, ["Checked", 2]]));
}

#[test]
fn without_a_summary_of_a_column_there_is_none() {
    let (_dir, conn) = books();
    for keys in [
        "",
        "    summaries:\n",
        "    summaries: {}\n",
        "    summaries: { price: Sum }\n",
    ] {
        let result = view(&conn, keys).unwrap();
        assert_eq!(result.summaries, None, "{keys}");
    }
}

#[test]
fn summaries_of_other_views_are_ignored_and_a_wrong_shape_is_an_error() {
    let (_dir, conn) = books();
    for kind in ["cards", "list", "kanban"] {
        let source = format!("views:\n  - type: {kind}\n    summaries: [Sum]\n");
        let result = query_now(&conn, &source, None).unwrap();
        assert!(
            result.summaries.is_none() && result.unsupported.is_empty(),
            "{kind}"
        );
    }
    for wrong in ["Sum", "[Sum]", "{ price: 1 }", "{ price: }", "{ 1: Sum }"] {
        let error = view(&conn, &format!("    summaries: {wrong}\n")).unwrap_err();
        assert!(error.contains("`summaries`"), "{wrong}: {error}");
    }
    // Only the shown view is checked.
    let source = "views:\n  - type: table\n  - type: table\n    summaries: 5\n";
    assert!(query_now(&conn, source, None).is_ok());
}

#[test]
fn every_built_in_name_of_the_fixture_is_answered() {
    let dir = TestDir::new("nixe-bases-summaries-fixture-");
    let vault = dir.join("vault");
    fs::create_dir_all(&vault).unwrap();
    fs::write(
        vault.join("Dune.md"),
        "---\nprice: 10\npages: 400\nfinished: 2026-01-02\nstarted: 2026-01-01\nowned: true\n---\n",
    )
    .unwrap();
    let mut conn = index::open(&dir.join("index.sqlite")).unwrap();
    index::scan(&mut conn, &vault, |_| {}).unwrap();
    let source = fs::read_to_string(
        std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../fixtures/bases/summaries.base"),
    )
    .unwrap();

    let mut names = std::collections::BTreeSet::new();
    for index in 0..views(&source).unwrap().len() {
        let result = query(&conn, &source, Some(index), None, None, 0).unwrap();
        assert!(result.unsupported.is_empty(), "{:?}", result.unsupported);
        for summary in result.summaries.unwrap().into_iter().flatten() {
            assert!(!summary.value.value.is_null(), "{}", summary.name);
            names.insert(summary.name);
        }
    }
    assert_eq!(names.len(), 14, "{names:?}");
}
