//! The tool `clip_link` of `nixe mcp` end to end.

use serde_json::json;

use super::mcp::{call, start_clip, tree};

/// Serves one page on a local port for as many requests as come.
fn serve_page(html: &'static str) -> String {
    use std::io::{Read, Write};
    let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let port = listener.local_addr().unwrap().port();
    std::thread::spawn(move || {
        for mut stream in listener.incoming().flatten() {
            let mut buf = [0u8; 2048];
            let _ = stream.read(&mut buf);
            let _ = write!(
                stream,
                "HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{html}",
                html.len()
            );
        }
    });
    format!("http://127.0.0.1:{port}/page")
}

#[tokio::test(flavor = "multi_thread")]
async fn clip_link_exists_only_with_the_flag() {
    let (_off, without, _) = start_clip("clip-off", &[]).await;
    let names: Vec<String> = without
        .list_all_tools()
        .await
        .unwrap()
        .iter()
        .map(|t| t.name.to_string())
        .collect();
    assert!(!names.contains(&"clip_link".to_string()), "{names:?}");
    let err = call(
        &without,
        "clip_link",
        json!({"url": "https://example.test/"}),
    )
    .await
    .unwrap_err();
    assert!(!err.is_empty());

    let (_on, with, _) = start_clip("clip-on", &["--allow-clip"]).await;
    let tools = with.list_all_tools().await.unwrap();
    let tool = tools.iter().find(|t| t.name == "clip_link").unwrap();
    let ann = tool.annotations.as_ref().unwrap();
    assert_eq!(ann.read_only_hint, Some(false));
    assert_eq!(ann.destructive_hint, Some(false));
    assert_eq!(tools.len(), 11);
}

#[tokio::test(flavor = "multi_thread")]
async fn clip_link_does_not_fetch_an_address_of_this_machine() {
    let (_base, client, vault) = start_clip("clip-local", &["--allow-clip"]).await;
    let url = serve_page("<html><head><title>Secret</title></head><body>token</body></html>");
    let err = call(&client, "clip_link", json!({ "url": url }))
        .await
        .unwrap_err();
    assert!(err.contains("not a public address"), "{err}");
    assert!(!vault.join("Links").exists());
}

#[tokio::test(flavor = "multi_thread")]
async fn clip_link_refuses_a_folder_outside_the_links_folder() {
    let (_base, client, vault) = start_clip("clip-folder", &["--allow-clip"]).await;
    let before = tree(&vault);
    let url = "https://example.test/never-fetched";
    let err = call(&client, "clip_link", json!({"url": url, "folder": "Notes"}))
        .await
        .unwrap_err();
    assert!(err.contains("outside the links folder"), "{err}");
    assert_eq!(tree(&vault), before);
}
