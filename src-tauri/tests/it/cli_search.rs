//! The search operators of `nixe search` (#1946): `OR` and the leading minus.

use nixe_lib::cli::execute;
use serde_json::Value;

use crate::test_dir::TestDir;

/// The paths `nixe search <args>` finds in a vault of three notes, sorted.
fn found(args: &[&str]) -> Vec<String> {
    let base = TestDir::new("nixe-cli-operators-");
    let (vault, data) = (base.join("vault"), base.join("data"));
    std::fs::create_dir_all(&vault).unwrap();
    for (file, text) in [
        ("Apple.md", "apple pie"),
        ("Banana.md", "banana bread"),
        ("Cherry.md", "cherry pie"),
    ] {
        std::fs::write(vault.join(file), text).unwrap();
    }
    let args: Vec<String> = ["search"]
        .iter()
        .chain(args)
        .chain(&["--json"])
        .map(|a| a.to_string())
        .collect();
    let mut out = Vec::new();
    execute(&args, &vault, &data, &mut out).unwrap();
    let hits: Value = serde_json::from_slice(&out).unwrap();
    let mut paths: Vec<String> = hits
        .as_array()
        .unwrap()
        .iter()
        .map(|h| h["path"].as_str().unwrap().to_string())
        .collect();
    paths.sort();
    paths
}

#[test]
fn search_takes_either_of_two_terms() {
    assert_eq!(found(&["apple", "OR", "banana"]), ["Apple.md", "Banana.md"]);
}

#[test]
fn search_leaves_out_what_follows_a_minus() {
    // A single dash is no option of the command line: the term reaches the query.
    assert_eq!(found(&["pie", "-cherry"]), ["Apple.md"]);
    assert!(found(&["-cherry"]).is_empty());
}
