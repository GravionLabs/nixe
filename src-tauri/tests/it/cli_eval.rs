//! `nixe eval` (#2000): the seed set `fixtures/search-eval.json` over `fixtures/vault/`.

use std::path::{Path, PathBuf};

use nixe_lib::cli::{execute, CliError};
use serde_json::{json, Value};

use crate::test_dir::TestDir;

/// The rank of each case of the seed set, in its order.
const RANKS: [Option<u64>; 14] = [
    Some(1),
    Some(1),
    Some(1),
    Some(2),
    Some(1),
    Some(1),
    Some(1),
    None,
    None,
    None,
    None,
    None,
    None,
    None,
];

fn repository() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("..")
}

/// Runs `nixe <args>` in the repository over the fixture vault.
fn run(args: &[&str]) -> Result<String, CliError> {
    let args: Vec<String> = args
        .iter()
        .chain(&["--vault", "fixtures/vault"])
        .map(|a| a.to_string())
        .collect();
    let mut out = Vec::new();
    execute(
        &args,
        &repository(),
        &TestDir::new("nixe-cli-eval-"),
        &mut out,
    )?;
    Ok(String::from_utf8(out).unwrap())
}

fn json_of(args: &[&str]) -> Value {
    let mut args = args.to_vec();
    args.push("--json");
    serde_json::from_str(&run(&args).unwrap()).unwrap()
}

#[test]
fn the_seed_set_reports_each_rank_and_the_hit_rates_as_json() {
    let report = json_of(&["eval", "fixtures/search-eval.json"]);
    let ranks: Vec<Option<u64>> = report["cases"]
        .as_array()
        .unwrap()
        .iter()
        .map(|c| c["rank"].as_u64())
        .collect();
    assert_eq!(ranks, RANKS);
    assert_eq!(
        report["cases"][0],
        json!({"query": "vault index", "expected": "Index.md", "rank": 1})
    );
    assert_eq!(report["total"], 14);
    assert_eq!(report["top5"], json!({"hits": 7, "rate": 0.5}));
    assert_eq!(report["top10"], json!({"hits": 7, "rate": 0.5}));
}

#[test]
fn the_seed_set_reports_each_rank_and_the_hit_rates_as_text() {
    let text = run(&["eval", "fixtures/search-eval.json"]).unwrap();
    let lines: Vec<&str> = text.lines().collect();
    assert_eq!(lines.len(), 16, "{text}");
    assert_eq!(lines[0], "        1  Index.md  vault index");
    assert_eq!(lines[3], "        2  folder/Note.md  sibling note");
    assert_eq!(
        lines[7],
        "not found  Links/Unread Page.md  bookmark to read later"
    );
    assert_eq!(lines[14], "in the first 5: 7/14 (50.0 %)");
    assert_eq!(lines[15], "in the first 10: 7/14 (50.0 %)");
}

#[test]
fn the_ranks_are_those_of_the_search_of_the_command_line() {
    let report = json_of(&["eval", "fixtures/search-eval.json"]);
    for case in report["cases"].as_array().unwrap() {
        let hits = json_of(&["search", case["query"].as_str().unwrap()]);
        let rank = hits
            .as_array()
            .unwrap()
            .iter()
            .position(|h| h["path"] == case["expected"])
            .map(|i| i as u64 + 1);
        assert_eq!(case["rank"].as_u64(), rank, "{case}");
    }
}

#[test]
fn a_set_that_cannot_be_used_fails_and_names_the_case() {
    let dir = TestDir::new("nixe-cli-eval-set-");
    let set = dir.join("set.json");
    let path = set.to_str().unwrap();
    for (text, expected) in [
        (
            r#"{"cases": [{"query": "a"}]}"#,
            "case 1: `expected` must be a text that is not empty",
        ),
        (
            r#"{"cases": [{"query": "a", "expected": "Note.md"}, {"query": "a", "expected": "Gone.md"}]}"#,
            "case 2: Gone.md: no such note in the vault",
        ),
        (
            r#"{"cases": [{"query": "/a(/", "expected": "Note.md"}]}"#,
            "case 1: /a(/: invalid regular expression: unclosed group",
        ),
    ] {
        std::fs::write(&set, text).unwrap();
        assert_eq!(
            run(&["eval", path]),
            Err(CliError::Failed(format!("{path}: {expected}")))
        );
    }
    let missing = run(&["eval", "no-such-set.json"]);
    assert!(
        matches!(&missing, Err(CliError::Failed(m)) if m.starts_with("no-such-set.json: ")),
        "{missing:?}"
    );
}

#[test]
fn eval_takes_exactly_one_set() {
    for args in [&["eval"][..], &["eval", "a.json", "b.json"]] {
        assert!(matches!(run(args), Err(CliError::Usage(_))), "{args:?}");
    }
}
