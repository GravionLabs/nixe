//! The MCP tool `search` with a `/regular expression/` that is none (#2141).

use std::path::Path;

use rmcp::{
    transport::{ConfigureCommandExt, TokioChildProcess},
    ServiceExt,
};
use serde_json::json;
use tokio::process::Command;

use crate::mcp::{call, mcp_command};
use crate::test_dir::TestDir;

#[tokio::test(flavor = "multi_thread")]
async fn search_returns_an_invalid_expression_as_an_error() {
    let data = TestDir::new("nixe-mcp-invalid-");
    let vault = Path::new(env!("CARGO_MANIFEST_DIR")).join("../fixtures/vault");
    let transport = TokioChildProcess::new(Command::from(mcp_command(&data)).configure(|cmd| {
        cmd.arg("--vault").arg(vault);
    }))
    .unwrap();
    let client = ().serve(transport).await.unwrap();

    let error = call(&client, "search", json!({"query": "/a(/"})).await;
    assert_eq!(
        error.unwrap_err(),
        "invalid regular expression: unclosed group"
    );
}
