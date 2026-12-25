//! The search operators of the `search` tool of `nixe mcp` (#1946): `OR` and the leading minus.

use rmcp::transport::{ConfigureCommandExt, TokioChildProcess};
use rmcp::ServiceExt;
use serde_json::json;
use tokio::process::Command;

use crate::mcp::{call, mcp_command, Client};
use crate::test_dir::TestDir;

#[tokio::test(flavor = "multi_thread")]
async fn the_search_tool_takes_or_and_a_minus() {
    let base = TestDir::new("nixe-mcp-operators-");
    let (vault, data) = (base.join("vault"), base.join("data"));
    std::fs::create_dir_all(&vault).unwrap();
    std::fs::create_dir_all(&data).unwrap();
    for (file, text) in [
        ("Apple.md", "apple pie"),
        ("Banana.md", "banana bread"),
        ("Cherry.md", "cherry pie"),
    ] {
        std::fs::write(vault.join(file), text).unwrap();
    }
    let transport = TokioChildProcess::new(Command::from(mcp_command(&data)).configure(|cmd| {
        cmd.arg("--vault").arg(&vault);
    }))
    .unwrap();
    let client: Client = ().serve(transport).await.unwrap();

    for (query, expected) in [
        ("apple OR banana", vec!["Apple.md", "Banana.md"]),
        ("pie -cherry", vec!["Apple.md"]),
    ] {
        let hits = call(&client, "search", json!({ "query": query }))
            .await
            .unwrap();
        let mut found: Vec<&str> = hits
            .as_array()
            .unwrap()
            .iter()
            .map(|h| h["path"].as_str().unwrap())
            .collect();
        found.sort_unstable();
        assert_eq!(found, expected, "{query}");
    }
}
