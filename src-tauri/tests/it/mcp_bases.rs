//! The tools `bases` and `base_rows` of `nixe mcp` end to end.

use rmcp::transport::{ConfigureCommandExt, TokioChildProcess};
use rmcp::ServiceExt;
use serde_json::{json, Value};
use tokio::process::Command;

use super::mcp::{call, mcp_command, start_clip, tree, Client};
use crate::test_dir::TestDir;

#[tokio::test(flavor = "multi_thread")]
async fn both_tools_are_read_only_and_answer_about_a_base_written_after_the_start() {
    let (_base, client, vault) = start_clip("bases", &["--allow-write"]).await;
    let tools = client.list_all_tools().await.unwrap();
    for name in ["bases", "base_rows"] {
        let tool = tools.iter().find(|t| t.name == name).unwrap();
        let hint = tool.annotations.as_ref().and_then(|a| a.read_only_hint);
        assert_eq!(hint, Some(true), "{name}");
    }
    assert_eq!(call(&client, "bases", json!({})).await.unwrap(), json!([]));

    std::fs::write(
        vault.join("Notes.base"),
        "views:\n  - type: map\n    name: L\n  - type: table\n    name: All\n    filters: file.ext == \"md\"\n  - type: list\n    name: Items\n    filters: file.ext == \"md\"\n",
    )
    .unwrap();
    std::fs::write(vault.join("Broken.base"), "views: [\n").unwrap();
    for i in 0..60 {
        std::fs::write(vault.join(format!("n{i:02}.md")), "").unwrap();
    }
    let before = tree(&vault);

    let bases = call(&client, "bases", json!({})).await.unwrap();
    assert_eq!(bases[0]["path"], "Broken.base");
    let error = bases[0]["error"].as_str().unwrap();
    assert!(error.starts_with("Invalid YAML: "), "{error}");
    assert_eq!(
        bases[1],
        json!({"path": "Notes.base", "views": [{"name": "L", "type": "map"}, {"name": "All", "type": "table"}, {"name": "Items", "type": "list"}], "error": null})
    );

    let all = call(&client, "base_rows", json!({"base": "notes"}))
        .await
        .unwrap();
    assert_eq!(all["base"], "Notes.base");
    assert_eq!(all["view"], "All");
    assert_eq!(all["total"], 61);
    assert_eq!(all["rows"].as_array().unwrap().len(), 50);
    assert_eq!(all["grouping"], Value::Null);
    // A list view answers in the shape of a table.
    let mut listed = call(
        &client,
        "base_rows",
        json!({"base": "Notes", "view": "items"}),
    )
    .await
    .unwrap();
    assert_eq!(listed["view"], "Items");
    listed["view"] = all["view"].clone();
    assert_eq!(listed, all);
    let two = call(
        &client,
        "base_rows",
        json!({"base": "Notes.base", "view": "all", "limit": 2}),
    )
    .await
    .unwrap();
    assert_eq!(two["total"], 61);
    assert_eq!(two["rows"].as_array().unwrap().len(), 2);
    assert_eq!(two["rows"][0]["path"], "Plain.md");

    let vault_path = vault.canonicalize().unwrap();
    for (args, message) in [
        (
            json!({"base": "../x"}),
            "../x: the path is outside the vault",
        ),
        (json!({"base": "Nope"}), "Base not found: Nope"),
        (
            json!({"base": "Notes", "view": "X"}),
            "View not found: X in Notes.base",
        ),
        (json!({"base": "Broken"}), error),
        (
            json!({"base": "Notes", "limit": 201}),
            "limit: 201 is not a number from 1 to 200",
        ),
    ] {
        let err = call(&client, "base_rows", args.clone()).await.unwrap_err();
        assert_eq!(err, message, "{args}");
        assert!(!err.contains(vault_path.to_str().unwrap()), "{err}");
    }
    // The server still answers, and the tools wrote nothing.
    assert!(call(&client, "bases", json!({})).await.is_ok());
    assert_eq!(tree(&vault), before);
}

#[tokio::test(flavor = "multi_thread")]
async fn base_rows_sums_all_rows_of_the_view_not_only_the_returned_ones() {
    let (_base, client, vault) = start_clip("bases-summaries", &[]).await;
    std::fs::write(
        vault.join("Sum.base"),
        "views:\n  - type: table\n    filters: file.ext == \"md\"\n    order: [file.name, price]\n    summaries: { price: Sum }\n",
    )
    .unwrap();
    for i in 1..=3 {
        std::fs::write(
            vault.join(format!("p{i}.md")),
            format!("---\nprice: {i}\n---\n"),
        )
        .unwrap();
    }

    let got = call(&client, "base_rows", json!({"base": "Sum", "limit": 1}))
        .await
        .unwrap();

    assert_eq!(got["rows"].as_array().unwrap().len(), 1);
    assert_eq!(got["summaries"], json!([null, {"name": "Sum", "value": 6}]));
}

#[tokio::test(flavor = "multi_thread")]
async fn with_several_vaults_both_tools_need_the_root() {
    let base = TestDir::new("nixe-mcp-bases-roots-");
    let (a, b, data) = (base.join("alpha"), base.join("beta"), base.join("data"));
    for dir in [&a, &b, &data] {
        std::fs::create_dir_all(dir).unwrap();
    }
    std::fs::write(b.join("Only.base"), "views:\n  - type: table\n").unwrap();
    let transport = TokioChildProcess::new(Command::from(mcp_command(&data)).configure(|cmd| {
        cmd.arg("--vault").arg(&a).arg("--vault").arg(&b);
    }))
    .unwrap();
    let client: Client = ().serve(transport).await.unwrap();

    for (tool, args) in [("bases", json!({})), ("base_rows", json!({"base": "Only"}))] {
        let err = call(&client, tool, args).await.unwrap_err();
        assert!(err.contains("name the root"), "{tool}: {err}");
    }
    let bases = call(&client, "bases", json!({"root": "beta"}))
        .await
        .unwrap();
    assert_eq!(bases[0]["path"], "Only.base");
    let rows = call(
        &client,
        "base_rows",
        json!({"base": "Only", "root": "beta"}),
    )
    .await
    .unwrap();
    assert_eq!(rows["base"], "Only.base");
}
