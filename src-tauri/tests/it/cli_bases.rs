//! `nixe bases` and `nixe base` against `fixtures/vault/` and against vaults in a temp directory.

use std::path::Path;

use nixe_lib::cli::{execute, CliError};
use serde_json::{json, Value};

use super::cli::data_dir;
use crate::test_dir::TestDir;

/// Runs the command in the vault at `vault` with the index in `data`.
fn run(vault: &Path, data: &Path, args: &[&str]) -> Result<String, CliError> {
    let args: Vec<String> = args.iter().map(|a| a.to_string()).collect();
    let mut out = Vec::new();
    execute(&args, vault, data, &mut out)?;
    Ok(String::from_utf8(out).unwrap())
}

fn fixture(name: &str, args: &[&str]) -> Result<String, CliError> {
    let vault = Path::new(env!("CARGO_MANIFEST_DIR")).join("../fixtures/vault");
    run(&vault, &data_dir(name), args)
}

/// A scratch directory with a vault of the files `files` in `vault/`.
fn vault_of(name: &str, files: &[(&str, &str)]) -> TestDir {
    let base = data_dir(name);
    for (path, text) in files {
        let file = base.join("vault").join(path);
        std::fs::create_dir_all(file.parent().unwrap()).unwrap();
        std::fs::write(file, text).unwrap();
    }
    base
}

fn in_vault(base: &TestDir, args: &[&str]) -> Result<String, CliError> {
    run(&base.join("vault"), &base.join("data"), args)
}

fn failed(result: Result<String, CliError>) -> String {
    match result {
        Err(CliError::Failed(message)) => message,
        other => panic!("not a failure: {other:?}"),
    }
}

#[test]
fn bases_lists_the_fixture_base_with_its_views() {
    assert_eq!(
        fixture("bases", &["bases"]).unwrap(),
        "Notes.base  All notes (table), By publication (table), Gallery (cards)\n"
    );
    let got: Value =
        serde_json::from_str(&fixture("bases-json", &["bases", "--json"]).unwrap()).unwrap();
    assert_eq!(
        got,
        json!([{"path": "Notes.base", "views": [
            {"name": "All notes", "type": "table"},
            {"name": "By publication", "type": "table"},
            {"name": "Gallery", "type": "cards"},
        ], "error": null}])
    );
}

#[test]
fn base_prints_the_grouped_view_of_the_fixture_as_text_and_json() {
    let args = ["base", "notes", "--view", "by publication"];
    let text = fixture("base", &args).unwrap();
    let json: Value =
        serde_json::from_str(&fixture("base-json", &[&args[..], &["--json"]].concat()).unwrap())
            .unwrap();
    assert_eq!(text, "file.name\tCount\npublished: true (1)\nMeta\t3\n");
    assert_eq!(
        json,
        json!({
            "base": "Notes.base",
            "view": "By publication",
            "columns": [
                {"id": "file.name", "label": "file.name"},
                {"id": "note.count", "label": "Count"},
            ],
            "total": 1,
            "rows": [{"path": "Meta.md", "cells": ["Meta", 3]}],
            "grouping": {"label": "published", "groups": [{"value": true, "rows": 1}]},
            "summaries": null,
            "unsupported": [],
        })
    );
}

#[test]
fn base_prints_a_list_view_like_a_table_with_the_same_keys() {
    let view = "name: V\n    order: [file.name, rating]\n    markers: number\n";
    let source = format!("views:\n  - type: list\n    {view}");
    let table = format!("views:\n  - type: table\n    {view}");
    let base = vault_of(
        "base-list",
        &[
            ("A.md", "---\nrating: 4\n---\n"),
            ("List.base", &source),
            ("Table.base", &table),
        ],
    );
    let listed = in_vault(&base, &["base", "List"]).unwrap();
    assert_eq!(listed, in_vault(&base, &["base", "Table"]).unwrap());
    assert!(listed.contains("A\t4\n"), "{listed}");
    let got: Value =
        serde_json::from_str(&in_vault(&base, &["base", "List", "--json"]).unwrap()).unwrap();
    let keys: Vec<&String> = got.as_object().unwrap().keys().collect();
    assert!(!keys.iter().any(|key| *key == "list"), "{keys:?}");
}

#[test]
fn base_answers_a_kanban_view_in_the_shape_of_a_grouped_table() {
    let view = "name: V\n    order: [file.name]\n    groupBy: { property: status }\n    \
                groupOrder: [open, done]\n";
    let source = format!("views:\n  - type: kanban\n    columnWidth: 300\n    {view}");
    let table = format!("views:\n  - type: table\n    {view}");
    let base = vault_of(
        "base-kanban",
        &[
            ("A.md", "---\nstatus: done\n---\n"),
            ("Board.base", &source),
            ("Table.base", &table),
        ],
    );
    let board = in_vault(&base, &["base", "Board"]).unwrap();
    assert_eq!(board, in_vault(&base, &["base", "Table"]).unwrap());
    assert!(board.contains("status: open (0)"), "{board}");
    let json = |name: &str| -> Value {
        serde_json::from_str(&in_vault(&base, &["base", name, "--json"]).unwrap()).unwrap()
    };
    let (mut board, table) = (json("Board"), json("Table"));
    board["base"] = table["base"].clone();
    assert_eq!(board, table);
}

#[test]
fn base_answers_this_cells_and_the_default_view() {
    let base = vault_of(
        "base-cells",
        &[
            (
                "Sub/Books.base",
                "formulas:\n  me: this.file.name\n  link: link(\"A\", \"Open\")\n  bad: nope()\n\
                 views:\n  - type: cards\n  - type: table\n    filters: file.ext == \"md\"\n    \
                 order: [file.name, tags, done, missing, formula.me, formula.link, formula.bad]\n",
            ),
            ("A.md", "---\ntags: [x, y]\ndone: false\n---\n"),
        ],
    );
    assert_eq!(
        in_vault(&base, &["base", "books"]).unwrap(),
        "file.name\ttags\tdone\tmissing\tme\tlink\tbad\n\
         A\tx, y\tfalse\t\tBooks.base\tOpen\tError: formula `bad`: unknown function `nope` in `nope()`\n"
    );
    let got: Value =
        serde_json::from_str(&in_vault(&base, &["base", "Sub/Books.base", "--json"]).unwrap())
            .unwrap();
    assert_eq!(got["view"], Value::Null);
    assert_eq!(got["grouping"], Value::Null);
    let cells = &got["rows"][0]["cells"];
    assert_eq!(cells[3], Value::Null);
    assert_eq!(
        cells[5],
        json!({"text": "Open", "path": "A.md", "url": null})
    );
    assert!(cells[6]["error"].is_string(), "{cells}");
    assert_eq!(
        in_vault(&base, &["base", "books", "--view", "view 1"]).unwrap(),
        "file.name\n\
         A\nBooks.base\n"
    );
}

#[test]
fn base_formats_in_the_language_of_the_vault_and_prints_the_rows_despite_unapplied_parts() {
    let base = vault_of(
        "base-locale",
        &[
            (".nixe/config.json", r#"{"language":"de"}"#),
            ("A.md", "---\ndue: 2026-06-10\n---\n"),
            (
                "Due.base",
                "formulas:\n  day: due.format(\"LL\")\nviews:\n  - type: table\n    \
                 filters: file.ext == \"md\"\n    order: [formula.day, file.nope]\n",
            ),
        ],
    );
    assert_eq!(
        in_vault(&base, &["base", "Due"]).unwrap(),
        "day\n10. Juni 2026\n"
    );
}

#[test]
fn base_json_has_the_summary_of_each_column_and_the_text_does_not() {
    let base = vault_of(
        "base-summaries",
        &[
            ("A.md", "---\nprice: 10\n---\n"),
            ("B.md", "---\nprice: 20\n---\n"),
            (
                "Sum.base",
                "views:\n  - type: table\n    filters: file.ext == \"md\"\n    \
                 order: [file.name, price]\n    summaries: { note.price: Average }\n",
            ),
        ],
    );
    let json: Value =
        serde_json::from_str(&in_vault(&base, &["base", "Sum", "--json"]).unwrap()).unwrap();
    assert_eq!(
        json["summaries"],
        json!([null, {"name": "Average", "value": 15}])
    );
    assert_eq!(
        in_vault(&base, &["base", "Sum"]).unwrap(),
        "file.name\tprice\nA\t10\nB\t20\n"
    );
}

#[test]
fn bases_skips_hidden_and_ignored_files_and_goes_on_after_a_broken_one() {
    let base = vault_of(
        "bases-list",
        &[
            ("Broken.base", "views: [\n"),
            ("Empty.base", ""),
            ("sub/Z.BASE", "views:\n  - type: table\n"),
            (".hidden/H.base", "views: []\n"),
            (".H.base", "views: []\n"),
            (".gitignore", "Ignored.base\n"),
            ("Ignored.base", "views: []\n"),
        ],
    );
    let text = in_vault(&base, &["bases"]).unwrap();
    let lines: Vec<&str> = text.lines().collect();
    assert_eq!(lines.len(), 3, "{text}");
    assert!(
        lines[0].starts_with("Broken.base  Error: Invalid YAML: "),
        "{text}"
    );
    assert_eq!(lines[1..], ["Empty.base", "sub/Z.BASE  View 1 (table)"]);
    let got: Value = serde_json::from_str(&in_vault(&base, &["bases", "--json"]).unwrap()).unwrap();
    assert_eq!(got[0]["views"], json!([]));
    assert!(got[0]["error"].is_string());
    assert_eq!(got[2]["views"], json!([{"name": null, "type": "table"}]));

    let none = vault_of("bases-none", &[("A.md", "")]);
    assert_eq!(in_vault(&none, &["bases"]).unwrap(), "");
    assert_eq!(in_vault(&none, &["bases", "--json"]).unwrap(), "[]\n");
}

#[test]
fn base_fails_with_the_message_of_what_is_wrong() {
    let base = vault_of(
        "base-fail",
        &[
            ("Broken.base", "views: [\n"),
            ("Map.base", "views:\n  - type: map\n    name: M\n"),
            ("Filter.base", "filters: nope()\nviews:\n  - type: table\n"),
            ("a/Twin.base", "views: []\n"),
            ("b/Twin.base", "views: []\n"),
        ],
    );
    let message = |args: &[&str]| failed(in_vault(&base, args));
    assert_eq!(message(&["base", "Nope"]), "Base not found: Nope");
    assert_eq!(message(&["base", "Twin"]), "Base not found: Twin");
    assert_eq!(
        message(&["base", "map", "--view", "X"]),
        "View not found: X in Map.base"
    );
    assert!(message(&["base", "Broken"]).starts_with("Invalid YAML: "));
    assert!(message(&["base", "Map"]).starts_with("Views of type \"map\""));
    assert!(message(&["base", "Filter"]).contains("filters"));
    for outside in ["/Map.base", "../Map"] {
        assert_eq!(
            message(&["base", outside]),
            format!("{outside}: the path is outside the vault")
        );
    }
}

#[test]
fn a_wrong_number_of_arguments_or_several_vaults_are_usage_errors() {
    for args in [
        &["base"][..],
        &["base", "a", "b"],
        &["bases", "a"],
        &["bases", "--vault", ".", "--vault", "folder"],
        &["base", "Notes", "--vault", ".", "--vault", "folder"],
    ] {
        let result = fixture("base-usage", args);
        assert!(matches!(result, Err(CliError::Usage(_))), "{args:?}");
    }
}
