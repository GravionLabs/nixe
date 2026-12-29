//! The command error of a failed query: a base carries its code (#1645).

use super::*;
use crate::command_error::{CommandError, ErrorCode};
use rusqlite::Connection;

/// The command error of a failed query.
pub(super) fn command_error(conn: &Connection, source: &str) -> CommandError {
    query(conn, source, None, None, None, 0).unwrap_err().into()
}

/// A scanned vault with the note `Projects/Network plan.md`.
fn network_plan() -> (TestDir, Connection) {
    let dir = TestDir::new("nixe-bases-errors-");
    let vault = dir.join("vault");
    fs::create_dir_all(vault.join("Projects")).unwrap();
    fs::write(vault.join("Projects/Network plan.md"), "text\n").unwrap();
    let mut conn = index::open(&dir.join("index.sqlite")).unwrap();
    index::scan(&mut conn, &vault, |_| {}).unwrap();
    (dir, conn)
}

#[test]
fn a_too_large_value_keeps_its_own_message_also_with_a_word_of_another_code() {
    let (_dir, conn) = network_plan();
    let expression = "file.name.repeat(1000000000) == \"x\"";

    let error = command_error(&conn, &filtered(expression));

    // The path holds "network": once the message of no network.
    assert_eq!(error.code, ErrorCode::Base);
    assert_eq!(
        error.detail,
        "Error in view filters: the value is too large in `file.name.repeat(1000000000) == \"x\"` \
         for the note `Projects/Network plan.md`."
    );
}

#[test]
fn the_words_of_a_base_are_no_code_of_git() {
    let (_dir, conn) = network_plan();

    let error = command_error(&conn, &filtered("resolved.conflict()"));

    // "conflict" once read as a Git conflict.
    assert_eq!(error.code, ErrorCode::Base);
    assert!(
        error.detail.contains("`resolved.conflict()`"),
        "{}",
        error.detail
    );
}

#[test]
fn the_error_of_the_views_of_an_invalid_base_is_a_base_error() {
    let error: CommandError = views("views: x").unwrap_err().into();

    assert_eq!(error.code, ErrorCode::Base);
    assert!(!error.detail.is_empty());
}

#[test]
fn the_message_of_an_unknown_formula_is_cut() {
    let (_dir, conn) = library();
    let source = format!(
        "views:\n  - type: table\n    order: ['formula.{}']\n",
        "x".repeat(10_000)
    );
    let result = query_now(&conn, &source, None).unwrap();
    let message = format!("unknown formula `{}…`", "x".repeat(40));
    assert_eq!(result.rows[0].cells[0], cell("error", json!(message)));
}

#[test]
fn a_base_without_a_table_view_and_invalid_yaml_are_errors() {
    let (_dir, conn) = indexed();
    let map = query_now(&conn, "views:\n  - type: map\n", None).unwrap_err();
    assert!(map.contains("\"map\""), "{map}");
    assert_eq!(
        query_now(&conn, "", None).unwrap_err(),
        "The base defines no view."
    );
    assert!(query_now(&conn, "views: [", None)
        .unwrap_err()
        .starts_with("Invalid YAML"));
}
