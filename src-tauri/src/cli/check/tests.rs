use super::*;
use crate::test_dir::TestDir;

/// `nixe check --links <args>` on a vault with one link note, with a check that finds no network.
fn offline(args: &[&str]) -> (String, String) {
    let vault = TestDir::new("nixe-check-offline-vault-");
    let data = TestDir::new("nixe-check-offline-data-");
    std::fs::write(
        vault.join("a.md"),
        "---\ntype: link\nurl: https://one.example/\n---\n",
    )
    .unwrap();
    let args: Vec<String> = args.iter().map(|a| a.to_string()).collect();
    let p = crate::cli::parse(&args).unwrap();
    let mut out = Vec::new();
    let error = run_with(&p, &vault, &data, &mut out, |notes, _, _| {
        assert_eq!(notes.len(), 1);
        Err(dead::OFFLINE.to_string())
    })
    .unwrap_err();
    let CliError::Failed(message) = error else {
        panic!("exit code 1 expected");
    };
    (String::from_utf8(out).unwrap(), message)
}

#[test]
fn without_a_network_the_report_has_no_dead_links_and_the_error_names_it() {
    let (text, message) = offline(&["--links"]);
    assert!(text.contains("Broken links (0)") && !text.contains("Dead links"));
    assert!(message.contains("no network"), "{message}");

    let (json, message) = offline(&["--links", "--json"]);
    let value: serde_json::Value = serde_json::from_str(&json).unwrap();
    assert!(value.get("deadLinks").is_none() && value.get("brokenLinks").is_some());
    assert!(message.contains("no network"), "{message}");
}
