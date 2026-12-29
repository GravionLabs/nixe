//! A search term with a leading minus on the command line of `nixe search` (#1946).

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
fn search_leaves_out_what_follows_a_minus() {
    // A single dash is no option of the command line: the term reaches the query.
    assert_eq!(found(&["pie", "-cherry"]), ["Apple.md"]);
}

#[test]
fn search_names_the_reason_of_an_invalid_expression_and_exits_with_2() {
    let base = TestDir::new("nixe-cli-invalid-");
    let vault = base.join("vault");
    std::fs::create_dir_all(&vault).unwrap();
    std::fs::write(vault.join("a.md"), "a(").unwrap();
    let data = base.join("data");
    // Where the app data directory resolves to on each platform.
    let output = std::process::Command::new(env!("CARGO_BIN_EXE_nixe"))
        .envs(["HOME", "XDG_DATA_HOME", "APPDATA"].map(|key| (key, &data)))
        .args(["search", "/a(/", "--vault"])
        .arg(&vault)
        .output()
        .unwrap();
    assert_eq!(output.status.code(), Some(2));
    assert!(output.stdout.is_empty());
    let stderr = String::from_utf8_lossy(&output.stderr);
    assert!(
        stderr.starts_with("nixe: invalid regular expression: unclosed group\n"),
        "{stderr}"
    );
}
