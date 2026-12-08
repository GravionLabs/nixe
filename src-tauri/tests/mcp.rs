//! `nixe mcp` end to end: the real binary is started over stdio, its tools are listed and each
//! one is called against `fixtures/vault/`. The index goes to a temp directory.

use std::path::{Path, PathBuf};

use rmcp::model::{CallToolRequestParams, CallToolResult};
use rmcp::service::RunningService;
use rmcp::transport::{ConfigureCommandExt, TokioChildProcess};
use rmcp::{RoleClient, ServiceExt};
use serde_json::{json, Value};
use tokio::process::Command;

// The same guard as the unit tests use: the directory is removed when it drops, also on a panic.
#[allow(dead_code)]
#[path = "../src/test_dir.rs"]
mod test_dir;
use test_dir::TestDir;

fn vault() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../fixtures/vault")
}

type Client = RunningService<RoleClient, ()>;

/// The client and the app data folder of its server; bind the folder first so the client drops first.
async fn start(name: &str) -> (TestDir, Client) {
    let data = TestDir::new(&format!("nixe-mcp-{name}-"));
    let transport =
        TokioChildProcess::new(Command::new(env!("CARGO_BIN_EXE_nixe")).configure(|cmd| {
            // Where the app data directory resolves to on each platform.
            cmd.env("HOME", &*data)
                .env("XDG_DATA_HOME", &*data)
                .env("APPDATA", &*data)
                .arg("mcp")
                .arg("--vault")
                .arg(vault());
        }))
        .unwrap();
    (data, ().serve(transport).await.unwrap())
}

async fn call(client: &Client, tool: &'static str, args: Value) -> Result<Value, String> {
    let args = args.as_object().cloned().unwrap_or_default();
    let result: CallToolResult = client
        .call_tool(CallToolRequestParams::new(tool).with_arguments(args))
        .await
        .map_err(|e| e.to_string())?;
    let text = result
        .content
        .iter()
        .filter_map(|c| c.as_text().map(|t| t.text.clone()))
        .collect::<String>();
    if result.is_error == Some(true) {
        return Err(text);
    }
    Ok(serde_json::from_str(&text).unwrap())
}

#[tokio::test(flavor = "multi_thread")]
async fn lists_the_eight_read_only_tools() {
    let (_data, client) = start("list").await;
    let tools = client.list_all_tools().await.unwrap();
    let mut names: Vec<String> = tools.iter().map(|t| t.name.to_string()).collect();
    names.sort();
    assert_eq!(
        names,
        [
            "backlinks",
            "notes_by_property",
            "outgoing_links",
            "read_note",
            "resolve_link",
            "search",
            "tags",
            "tasks"
        ]
    );
    for tool in &tools {
        let hint = tool.annotations.as_ref().and_then(|a| a.read_only_hint);
        assert_eq!(hint, Some(true), "{} is not read-only", tool.name);
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn every_tool_answers_against_the_fixture_vault() {
    let (_data, client) = start("calls").await;

    let hits = call(&client, "search", json!({"query": "body-tag"}))
        .await
        .unwrap();
    assert!(hits
        .as_array()
        .unwrap()
        .iter()
        .any(|h| h["path"] == "Frontmatter.md"));

    let back = call(&client, "backlinks", json!({"note": "Note"}))
        .await
        .unwrap();
    assert!(back
        .as_array()
        .unwrap()
        .iter()
        .any(|b| b["source"] == "Index.md"));

    let out = call(&client, "outgoing_links", json!({"note": "Index.md"}))
        .await
        .unwrap();
    assert!(out
        .as_array()
        .unwrap()
        .iter()
        .any(|l| l["resolved"] == "Note.md"));

    let tags = call(&client, "tags", json!({})).await.unwrap();
    assert!(tags
        .as_array()
        .unwrap()
        .iter()
        .any(|t| t["tag"] == "body-tag"));

    let by_prop = call(
        &client,
        "notes_by_property",
        json!({"key": "list", "value": "two"}),
    )
    .await
    .unwrap();
    assert_eq!(
        by_prop,
        json!([{"path": "Frontmatter.md", "title": "Frontmatter", "value": ["one", "two"]}])
    );
    let any_value = call(&client, "notes_by_property", json!({"key": "number"}))
        .await
        .unwrap();
    assert_eq!(any_value[0]["value"], json!(42));

    let note = call(&client, "read_note", json!({"note": "folder/Deep"}))
        .await
        .unwrap();
    assert_eq!(note["path"], "folder/Deep.md");
    assert_eq!(
        note["content"],
        std::fs::read_to_string(vault().join("folder/Deep.md")).unwrap()
    );

    let found = call(&client, "resolve_link", json!({"target": "Deep"}))
        .await
        .unwrap();
    assert_eq!(found, json!({"path": "folder/Deep.md"}));
    let missing = call(&client, "resolve_link", json!({"target": "Nope"}))
        .await
        .unwrap();
    assert_eq!(missing, json!({"path": null}));
}

#[tokio::test(flavor = "multi_thread")]
async fn a_path_outside_the_vault_is_refused() {
    let (_data, client) = start("outside").await;
    for (tool, args) in [
        ("read_note", json!({"note": "../Cargo.toml"})),
        ("read_note", json!({"note": "/etc/passwd"})),
        ("backlinks", json!({"note": "../README.md"})),
        ("outgoing_links", json!({"note": "folder/../../x.md"})),
        ("resolve_link", json!({"target": "../x"})),
    ] {
        let err = call(&client, tool, args.clone()).await.unwrap_err();
        assert!(err.contains("outside the vault"), "{tool} {args}: {err}");
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn results_hold_vault_relative_paths_only() {
    let (_data, client) = start("relative").await;
    let notes = call(&client, "notes_by_property", json!({"key": "title"}))
        .await
        .unwrap();
    let vault = vault().canonicalize().unwrap();
    let text = notes.to_string();
    assert!(!text.contains(vault.to_str().unwrap()));
    for n in notes.as_array().unwrap() {
        assert!(!Path::new(n["path"].as_str().unwrap()).is_absolute());
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn several_vaults_are_searched_together() {
    let base = TestDir::new("nixe-mcp-roots-");
    let (a, b) = (base.join("alpha"), base.join("beta"));
    for (dir, file, text) in [
        (&a, "One.md", "#red\nshared words"),
        (&b, "Two.md", "#blue\nshared more"),
    ] {
        std::fs::create_dir_all(dir).unwrap();
        std::fs::write(dir.join(file), text).unwrap();
    }
    let data = base.join("data");
    std::fs::create_dir_all(&data).unwrap();
    let transport =
        TokioChildProcess::new(Command::new(env!("CARGO_BIN_EXE_nixe")).configure(|cmd| {
            cmd.env("HOME", &data)
                .env("XDG_DATA_HOME", &data)
                .env("APPDATA", &data)
                .arg("mcp")
                .arg("--vault")
                .arg(&a)
                .arg("--vault")
                .arg(&b);
        }))
        .unwrap();
    let client: Client = ().serve(transport).await.unwrap();

    let hits = call(&client, "search", json!({"query": "shared"}))
        .await
        .unwrap();
    let found: Vec<(String, String)> = hits
        .as_array()
        .unwrap()
        .iter()
        .map(|h| {
            (
                h["root"].as_str().unwrap().into(),
                h["path"].as_str().unwrap().into(),
            )
        })
        .collect();
    assert!(
        found.contains(&("alpha".into(), "One.md".into())),
        "{found:?}"
    );
    assert!(
        found.contains(&("beta".into(), "Two.md".into())),
        "{found:?}"
    );

    let only = call(&client, "search", json!({"query": "shared root:beta"}))
        .await
        .unwrap();
    assert_eq!(only.as_array().unwrap().len(), 1);
    let only = call(
        &client,
        "search",
        json!({"query": "shared", "roots": ["alpha"]}),
    )
    .await
    .unwrap();
    assert_eq!(only[0]["root"], "alpha");

    let tags = call(&client, "tags", json!({})).await.unwrap();
    assert_eq!(tags.as_array().unwrap().len(), 2);

    let err = call(&client, "tasks", json!({})).await.unwrap_err();
    assert!(err.contains("name the root"), "{err}");
    let none = call(&client, "tasks", json!({"root": "beta"}))
        .await
        .unwrap();
    assert_eq!(none, json!([]));

    // A tool about one note needs the root once there are several.
    let err = call(&client, "read_note", json!({"note": "One"}))
        .await
        .unwrap_err();
    assert!(err.contains("name the root"), "{err}");
    let note = call(&client, "read_note", json!({"note": "Two", "root": "beta"}))
        .await
        .unwrap();
    assert_eq!(note["path"], "Two.md");
    let err = call(&client, "read_note", json!({"note": "One", "root": "nope"}))
        .await
        .unwrap_err();
    assert!(err.contains("no such root"), "{err}");
}

#[tokio::test(flavor = "multi_thread")]
async fn tasks_filters_the_open_tasks_and_sees_new_ones() {
    let (_base, client, vault) = start_clip("tasks", &[]).await;
    std::fs::create_dir_all(vault.join(".obsidian")).unwrap();
    std::fs::write(
        vault.join(".obsidian/templates.json"),
        r#"{"folder": "Templates"}"#,
    )
    .unwrap();
    for dir in ["Templates", "Work"] {
        std::fs::create_dir_all(vault.join(dir)).unwrap();
    }
    std::fs::write(vault.join("Templates/Todo.md"), "- [ ] from a template\n").unwrap();
    assert_eq!(call(&client, "tasks", json!({})).await.unwrap(), json!([]));

    // Written after the server started and answered once: the index follows.
    std::fs::write(
        vault.join("Work/Plan.md"),
        "# Week\n- [ ] Call Ada #urgent\n- [x] Send report #urgent\n",
    )
    .unwrap();
    std::fs::write(vault.join("Home.md"), "- [ ] water plants\n").unwrap();

    let open = json!({"path": "Work/Plan.md", "title": "Plan", "line": 2,
        "text": "Call Ada #urgent", "done": false, "heading": "Week",
        "source": "- [ ] Call Ada #urgent"});
    let all = call(&client, "tasks", json!({})).await.unwrap();
    assert_eq!(all.as_array().unwrap().len(), 2, "{all}");
    assert_eq!(all[0]["path"], "Home.md");
    assert_eq!(all[0]["heading"], Value::Null);
    assert_eq!(all[1], open);

    for args in [
        json!({"text": "ada"}),
        json!({"path": "Work/"}),
        json!({"tags": ["urgent"]}),
    ] {
        let found = call(&client, "tasks", args.clone()).await.unwrap();
        assert_eq!(found, json!([open]), "{args}");
    }
    let done = call(&client, "tasks", json!({"tags": ["urgent"], "done": true}))
        .await
        .unwrap();
    assert_eq!(done.as_array().unwrap().len(), 2, "{done}");
    assert_eq!(done[1]["done"], true);

    let err = call(&client, "tasks", json!({"path": "../x"}))
        .await
        .unwrap_err();
    assert!(err.contains("outside the vault"), "{err}");
}

/// A temp vault and a server over it, with `extra` arguments after `mcp --vault`; bind the
/// folder first so the client drops first.
async fn start_clip(name: &str, extra: &[&str]) -> (TestDir, Client, PathBuf) {
    let base = TestDir::new(&format!("nixe-mcp-{name}-"));
    let (vault, data) = (base.join("vault"), base.join("data"));
    std::fs::create_dir_all(&vault).unwrap();
    std::fs::create_dir_all(&data).unwrap();
    std::fs::write(vault.join("Plain.md"), "plain").unwrap();
    let transport =
        TokioChildProcess::new(Command::new(env!("CARGO_BIN_EXE_nixe")).configure(|cmd| {
            cmd.env("HOME", &data)
                .env("XDG_DATA_HOME", &data)
                .env("APPDATA", &data)
                .arg("mcp")
                .arg("--vault")
                .arg(&vault)
                .args(extra);
        }))
        .unwrap();
    let client = ().serve(transport).await.unwrap();
    (base, client, vault)
}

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
    assert_eq!(tools.len(), 9);
}

#[tokio::test(flavor = "multi_thread")]
async fn clip_link_creates_a_note_then_returns_it_and_search_sees_it() {
    let (_base, client, vault) = start_clip("clip-new", &["--allow-clip"]).await;
    let url = serve_page(
        "<html><head><title>Zebrafinch notes</title></head><body><article><p>Quokka facts \
         and some more readable words so that the reader keeps this text around.</p></article></body></html>",
    );
    let made = call(&client, "clip_link", json!({"url": url, "tags": ["bird"]}))
        .await
        .unwrap();
    assert_eq!(made["created"], true);
    let path = made["path"].as_str().unwrap().to_string();
    assert!(
        path.starts_with("Links/") && !Path::new(&path).is_absolute(),
        "{path}"
    );
    let text = std::fs::read_to_string(vault.join(&path)).unwrap();
    assert!(text.contains("type: link"), "{text}");

    let hits = call(&client, "search", json!({"query": "Zebrafinch"}))
        .await
        .unwrap();
    assert!(hits
        .as_array()
        .unwrap()
        .iter()
        .any(|h| h["path"] == path.as_str()));

    // The same URL again returns the note and changes nothing.
    let again = call(&client, "clip_link", json!({"url": url, "title": "Other"}))
        .await
        .unwrap();
    assert_eq!(again["created"], false);
    assert_eq!(again["path"], path.as_str());
    assert_eq!(std::fs::read_to_string(vault.join(&path)).unwrap(), text);
    assert_eq!(std::fs::read_dir(vault.join("Links")).unwrap().count(), 1);
}

#[tokio::test(flavor = "multi_thread")]
async fn clip_link_refuses_a_folder_outside_the_links_folder() {
    let (_base, client, vault) = start_clip("clip-folder", &["--allow-clip"]).await;
    let url = "https://example.test/never-fetched";
    for folder in ["Notes", "../x", "/tmp", "Links2", "."] {
        let err = call(&client, "clip_link", json!({"url": url, "folder": folder}))
            .await
            .unwrap_err();
        assert!(
            err.contains("outside the links folder") || err.contains("outside the vault"),
            "{folder}: {err}"
        );
    }
    assert!(!vault.join("Notes").exists());
    let err = call(&client, "clip_link", json!({"url": "ftp://x"}))
        .await
        .unwrap_err();
    assert!(err.contains("http"), "{err}");
}

/// Every file and folder below `dir`, vault-relative, sorted.
fn tree(dir: &Path) -> Vec<String> {
    fn walk(base: &Path, dir: &Path, out: &mut Vec<String>) {
        for entry in std::fs::read_dir(dir).unwrap().flatten() {
            let path = entry.path();
            out.push(
                path.strip_prefix(base)
                    .unwrap()
                    .to_string_lossy()
                    .replace('\\', "/"),
            );
            if entry.file_type().unwrap().is_dir() {
                walk(base, &path, out);
            }
        }
    }
    let mut out = Vec::new();
    walk(dir, dir, &mut out);
    out.sort();
    out
}

#[tokio::test(flavor = "multi_thread")]
async fn create_note_exists_only_with_the_flag() {
    let (_off, without, _) = start_clip("write-off", &["--allow-clip"]).await;
    let tools = without.list_all_tools().await.unwrap();
    assert!(tools.iter().all(|t| t.name != "create_note"));
    assert_eq!(tools.len(), 9);
    let err = call(&without, "create_note", json!({"title": "Nope"}))
        .await
        .unwrap_err();
    assert!(!err.is_empty());

    let (_on, with, vault) = start_clip("write-on", &["--allow-write"]).await;
    let tools = with.list_all_tools().await.unwrap();
    let mut names: Vec<String> = tools.iter().map(|t| t.name.to_string()).collect();
    names.sort();
    assert_eq!(names.len(), 11, "{names:?}");
    let listed = tools.iter().find(|t| t.name == "tasks").unwrap();
    let hint = listed.annotations.as_ref().and_then(|a| a.read_only_hint);
    assert_eq!(hint, Some(true));
    assert!(!names.contains(&"clip_link".to_string()), "{names:?}");
    let tool = tools.iter().find(|t| t.name == "create_note").unwrap();
    let ann = tool.annotations.as_ref().unwrap();
    assert_eq!(ann.read_only_hint, Some(false));
    assert_eq!(ann.destructive_hint, Some(false));
    assert_eq!(ann.idempotent_hint, Some(false));
    assert!(!vault.join("Nope.md").exists());
}

#[tokio::test(flavor = "multi_thread")]
async fn create_note_uses_the_new_note_folder_a_folder_and_a_template() {
    let (_base, client, vault) = start_clip("write-new", &["--allow-write"]).await;
    std::fs::create_dir_all(vault.join(".obsidian")).unwrap();
    std::fs::write(
        vault.join(".obsidian/app.json"),
        r#"{"newFileLocation": "folder", "newFileFolderPath": "Inbox"}"#,
    )
    .unwrap();
    std::fs::write(
        vault.join(".obsidian/templates.json"),
        r#"{"folder": "Templates"}"#,
    )
    .unwrap();
    std::fs::create_dir_all(vault.join("Templates")).unwrap();
    std::fs::write(vault.join("Templates/Meeting.md"), "# {{title}}\n").unwrap();

    let made = call(
        &client,
        "create_note",
        json!({"title": "Capybara", "content": "Wombatfacts here"}),
    )
    .await
    .unwrap();
    assert_eq!(made, json!({"path": "Inbox/Capybara.md", "created": true}));
    assert_eq!(
        std::fs::read_to_string(vault.join("Inbox/Capybara.md")).unwrap(),
        "Wombatfacts here"
    );

    let made = call(
        &client,
        "create_note",
        json!({"title": "Deep", "folder": "Projects/new"}),
    )
    .await
    .unwrap();
    assert_eq!(made["path"], "Projects/new/Deep.md");
    assert_eq!(
        std::fs::read_to_string(vault.join("Projects/new/Deep.md")).unwrap(),
        ""
    );

    let made = call(
        &client,
        "create_note",
        json!({"title": "Standup", "folder": "Meetings", "template": "Meeting", "content": "- item"}),
    )
    .await
    .unwrap();
    assert_eq!(made["path"], "Meetings/Standup.md");
    assert_eq!(
        std::fs::read_to_string(vault.join("Meetings/Standup.md")).unwrap(),
        "# Standup\n- item\n"
    );

    // The same session finds the new note.
    let hits = call(&client, "search", json!({"query": "Wombatfacts"}))
        .await
        .unwrap();
    assert!(hits
        .as_array()
        .unwrap()
        .iter()
        .any(|h| h["path"] == "Inbox/Capybara.md"));

    let err = call(
        &client,
        "create_note",
        json!({"title": "X", "template": "../Plain"}),
    )
    .await
    .unwrap_err();
    assert!(err.contains("outside"), "{err}");
    let err = call(
        &client,
        "create_note",
        json!({"title": "X", "template": "Plain"}),
    )
    .await
    .unwrap_err();
    assert!(err.contains("no such template"), "{err}");
    let err = call(
        &client,
        "create_note",
        json!({"title": "X", "template": "Inbox/Capybara"}),
    )
    .await
    .unwrap_err();
    assert!(err.contains("outside the template folder"), "{err}");
    assert!(!vault.join("Inbox/X.md").exists());
}

#[tokio::test(flavor = "multi_thread")]
async fn create_note_never_replaces_a_note() {
    let (_base, client, vault) = start_clip("write-exists", &["--allow-write"]).await;
    let before = std::fs::read(vault.join("Plain.md")).unwrap();
    let err = call(
        &client,
        "create_note",
        json!({"title": "Plain", "content": "other"}),
    )
    .await
    .unwrap_err();
    assert!(err.contains("Plain.md") && err.contains("exists"), "{err}");
    assert!(!err.contains(&*vault.to_string_lossy()), "{err}");
    assert_eq!(std::fs::read(vault.join("Plain.md")).unwrap(), before);
}

#[tokio::test(flavor = "multi_thread")]
async fn create_note_refuses_folders_outside_the_vault_and_hidden_ones() {
    let (base, client, vault) = start_clip("write-refuse", &["--allow-write"]).await;
    let outside = base.join("outside");
    std::fs::create_dir_all(&outside).unwrap();
    std::fs::create_dir_all(vault.join(".git")).unwrap();
    let mut folders = vec![
        "../x",
        "/abs",
        "C:\\x",
        ".git",
        ".nixe",
        ".agents/scripts",
        "a/.hidden",
    ];
    #[cfg(unix)]
    {
        std::os::unix::fs::symlink(&outside, vault.join("escape")).unwrap();
        folders.push("escape");
        folders.push("escape/deeper");
    }
    let before = tree(&vault);
    for folder in folders {
        let err = call(
            &client,
            "create_note",
            json!({"title": "Planted", "folder": folder, "content": "x"}),
        )
        .await
        .unwrap_err();
        assert!(
            err.contains("outside the vault") || err.contains("hidden"),
            "{folder}: {err}"
        );
    }
    assert_eq!(tree(&vault), before);
    assert_eq!(tree(&outside), Vec::<String>::new());
}

#[tokio::test(flavor = "multi_thread")]
async fn append_note_exists_only_with_the_flag() {
    let (_off, without, vault) = start_clip("append-off", &["--allow-clip"]).await;
    let tools = without.list_all_tools().await.unwrap();
    assert!(tools.iter().all(|t| t.name != "append_note"));
    let err = call(
        &without,
        "append_note",
        json!({"note": "Plain", "text": "x"}),
    )
    .await
    .unwrap_err();
    assert!(!err.is_empty());
    assert_eq!(std::fs::read(vault.join("Plain.md")).unwrap(), b"plain");

    let (_on, with, _) = start_clip("append-on", &["--allow-write"]).await;
    let tools = with.list_all_tools().await.unwrap();
    let tool = tools.iter().find(|t| t.name == "append_note").unwrap();
    let ann = tool.annotations.as_ref().unwrap();
    assert_eq!(ann.read_only_hint, Some(false));
    assert_eq!(ann.destructive_hint, Some(false));
    assert_eq!(ann.idempotent_hint, Some(false));
}

#[tokio::test(flavor = "multi_thread")]
async fn append_note_adds_a_line_and_search_sees_it() {
    let (_base, client, vault) = start_clip("append-note", &["--allow-write"]).await;
    let before = "---\r\na: 1\r\n---\r\n# Log  \r\n\ttab";
    std::fs::create_dir_all(vault.join("Notes")).unwrap();
    std::fs::write(vault.join("Notes/Log.md"), before).unwrap();

    let made = call(
        &client,
        "append_note",
        json!({"note": "Log", "text": "Axolotlfacts"}),
    )
    .await
    .unwrap();
    assert_eq!(made, json!({"path": "Notes/Log.md", "created": false}));
    assert_eq!(
        std::fs::read_to_string(vault.join("Notes/Log.md")).unwrap(),
        format!("{before}\nAxolotlfacts\n")
    );
    let hits = call(&client, "search", json!({"query": "Axolotlfacts"}))
        .await
        .unwrap();
    assert!(hits
        .as_array()
        .unwrap()
        .iter()
        .any(|h| h["path"] == "Notes/Log.md"));

    // By path, with and without the extension.
    for note in ["Notes/Log", "Notes/Log.md"] {
        call(
            &client,
            "append_note",
            json!({"note": note, "text": "more"}),
        )
        .await
        .unwrap();
    }
    assert_eq!(
        std::fs::read_to_string(vault.join("Notes/Log.md")).unwrap(),
        format!("{before}\nAxolotlfacts\nmore\nmore\n")
    );
}

#[tokio::test(flavor = "multi_thread")]
async fn append_note_refuses_bad_notes_and_writes_nothing() {
    let (base, client, vault) = start_clip("append-refuse", &["--allow-write"]).await;
    for dir in ["a", "b", ".nixe"] {
        std::fs::create_dir_all(vault.join(dir)).unwrap();
        std::fs::write(vault.join(dir).join("Twice.md"), dir).unwrap();
    }
    std::fs::write(vault.join(".nixe/Hidden.md"), "hidden").unwrap();
    std::fs::write(base.join("x.md"), "outside").unwrap();
    let absolute = base.join("x.md").to_string_lossy().into_owned();
    let before = tree(&vault);
    let bad = [
        json!({"note": "Missing", "text": "x"}),
        json!({"note": "Twice", "text": "x"}),
        json!({"note": "../x", "text": "x"}),
        json!({"note": absolute, "text": "x"}),
        json!({"note": ".nixe/Hidden", "text": "x"}),
        json!({"note": ".nixe/Hidden.md", "text": "x"}),
        json!({"note": "Plain", "text": ""}),
        json!({"note": "Plain", "daily": true, "text": "x"}),
        json!({"daily": false, "text": "x"}),
        json!({"text": "x"}),
    ];
    for args in bad {
        let err = call(&client, "append_note", args.clone()).await;
        assert!(err.is_err(), "{args}: {err:?}");
    }
    assert_eq!(tree(&vault), before);
    for (file, text) in [
        ("Plain.md", "plain"),
        ("a/Twice.md", "a"),
        ("b/Twice.md", "b"),
        (".nixe/Hidden.md", "hidden"),
        ("../x.md", "outside"),
    ] {
        assert_eq!(std::fs::read_to_string(vault.join(file)).unwrap(), text);
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn append_note_creates_the_daily_note_from_its_template() {
    let (_base, client, vault) = start_clip("append-daily", &["--allow-write"]).await;
    std::fs::create_dir_all(vault.join(".nixe")).unwrap();
    // A format without date tokens: the name does not depend on the day the test runs.
    std::fs::write(
        vault.join(".nixe/config.json"),
        r#"{"daily": {"folder": "Journal", "format": "[today]", "template": "Templates/Daily"}}"#,
    )
    .unwrap();
    std::fs::create_dir_all(vault.join("Templates")).unwrap();
    std::fs::write(vault.join("Templates/Daily.md"), "# {{title}}\n").unwrap();

    let first = call(
        &client,
        "append_note",
        json!({"daily": true, "text": "- one"}),
    )
    .await
    .unwrap();
    assert_eq!(first, json!({"path": "Journal/today.md", "created": true}));
    let second = call(
        &client,
        "append_note",
        json!({"daily": true, "text": "- Numbatfacts"}),
    )
    .await
    .unwrap();
    assert_eq!(second["created"], false);
    assert_eq!(
        std::fs::read_to_string(vault.join("Journal/today.md")).unwrap(),
        "# today\n- one\n- Numbatfacts\n"
    );
    let hits = call(&client, "search", json!({"query": "Numbatfacts"}))
        .await
        .unwrap();
    assert!(hits
        .as_array()
        .unwrap()
        .iter()
        .any(|h| h["path"] == "Journal/today.md"));
}

#[tokio::test(flavor = "multi_thread")]
async fn set_property_exists_only_with_the_flag() {
    let (_off, without, vault) = start_clip("property-off", &["--allow-clip"]).await;
    let tools = without.list_all_tools().await.unwrap();
    assert!(tools.iter().all(|t| t.name != "set_property"));
    let args = json!({"note": "Plain", "key": "status", "value": "done"});
    let err = call(&without, "set_property", args).await.unwrap_err();
    assert!(!err.is_empty());
    assert_eq!(std::fs::read(vault.join("Plain.md")).unwrap(), b"plain");

    let (_on, with, _) = start_clip("property-on", &["--allow-write"]).await;
    let tools = with.list_all_tools().await.unwrap();
    let tool = tools.iter().find(|t| t.name == "set_property").unwrap();
    let ann = tool.annotations.as_ref().unwrap();
    assert_eq!(ann.read_only_hint, Some(false));
    assert_eq!(ann.destructive_hint, Some(false));
    assert_eq!(ann.idempotent_hint, Some(true));
}

#[tokio::test(flavor = "multi_thread")]
async fn set_property_is_seen_by_notes_by_property() {
    let fixture = vault().join("Frontmatter.md");
    let (_base, client, vault) = start_clip("property-set", &["--allow-write"]).await;
    let copy = vault.join("Frontmatter.md");
    std::fs::copy(fixture, &copy).unwrap();
    let before = std::fs::read_to_string(&copy).unwrap();

    let made = call(
        &client,
        "set_property",
        json!({"note": "Frontmatter", "key": "status", "value": "done"}),
    )
    .await
    .unwrap();
    assert_eq!(
        made,
        json!({"path": "Frontmatter.md", "key": "status", "value": "done"})
    );
    let found = call(
        &client,
        "notes_by_property",
        json!({"key": "status", "value": "done"}),
    )
    .await
    .unwrap();
    assert!(found
        .as_array()
        .unwrap()
        .iter()
        .any(|n| n["path"] == "Frontmatter.md"));
    // Only one line was added.
    let after = std::fs::read_to_string(&copy).unwrap();
    assert_eq!(after.replacen("status: done\n", "", 1), before);

    for value in [json!(7), json!(true), json!(["a", "b"])] {
        let made = call(
            &client,
            "set_property",
            json!({"note": "Frontmatter.md", "key": "status", "value": value}),
        )
        .await
        .unwrap();
        assert_eq!(made["value"], value);
        let found = call(&client, "notes_by_property", json!({"key": "status"}))
            .await
            .unwrap();
        assert_eq!(found[0]["value"], value);
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn set_property_refuses_bad_calls_and_writes_nothing() {
    let (_base, client, vault) = start_clip("property-refuse", &["--allow-write"]).await;
    std::fs::create_dir_all(vault.join(".nixe")).unwrap();
    std::fs::write(vault.join(".nixe/Hidden.md"), "hidden").unwrap();
    std::fs::write(vault.join("Broken.md"), "---\na: [\n---\n").unwrap();
    let before = tree(&vault);
    let bad = [
        json!({"note": "Plain", "key": "k", "value": {"a": 1}}),
        json!({"note": "Plain", "key": "k", "value": null}),
        json!({"note": "Plain", "key": "k", "value": [1]}),
        json!({"note": "Plain", "key": "k"}),
        json!({"note": "Plain", "key": "a:b", "value": "x"}),
        json!({"note": "Missing", "key": "k", "value": "x"}),
        json!({"note": ".nixe/Hidden", "key": "k", "value": "x"}),
        json!({"note": ".nixe/Hidden.md", "key": "k", "value": "x"}),
        json!({"note": "../x", "key": "k", "value": "x"}),
        json!({"note": "Broken", "key": "k", "value": "x"}),
    ];
    for args in bad {
        let err = call(&client, "set_property", args.clone()).await;
        assert!(err.is_err(), "{args}: {err:?}");
    }
    assert_eq!(tree(&vault), before);
    for (file, text) in [
        ("Plain.md", "plain"),
        (".nixe/Hidden.md", "hidden"),
        ("Broken.md", "---\na: [\n---\n"),
    ] {
        assert_eq!(std::fs::read_to_string(vault.join(file)).unwrap(), text);
    }
}

/// Makes `vault` a Git repository on `main` with one commit of its files (no `git` binary).
fn git_init(vault: &Path) -> git2::Repository {
    let repo = git2::Repository::init(vault).unwrap();
    repo.set_head("refs/heads/main").unwrap();
    {
        let mut index = repo.index().unwrap();
        index
            .add_all(["*"], git2::IndexAddOption::DEFAULT, None)
            .unwrap();
        index.write().unwrap();
        let tree = repo.find_tree(index.write_tree().unwrap()).unwrap();
        let sig = git2::Signature::now("Owner", "owner@example.com").unwrap();
        repo.commit(Some("HEAD"), &sig, &sig, "init", &tree, &[])
            .unwrap();
    }
    repo
}

/// Starts `nixe mcp --vault <vault> <extra>` and returns its exit code and stderr; for arguments
/// the server refuses at start, so it ends without reading stdin.
fn refused(data: &Path, vault: &Path, extra: &[&str]) -> (Option<i32>, String) {
    let out = std::process::Command::new(env!("CARGO_BIN_EXE_nixe"))
        .env("HOME", data)
        .env("XDG_DATA_HOME", data)
        .env("APPDATA", data)
        .arg("mcp")
        .arg("--vault")
        .arg(vault)
        .args(extra)
        .stdin(std::process::Stdio::null())
        .output()
        .unwrap();
    (
        out.status.code(),
        String::from_utf8_lossy(&out.stderr).into_owned(),
    )
}

#[test]
fn review_branch_is_refused_at_start_without_its_preconditions() {
    let base = TestDir::new("nixe-mcp-review-refuse-");
    let (vault, data) = (base.join("vault"), base.join("data"));
    std::fs::create_dir_all(&vault).unwrap();
    std::fs::create_dir_all(&data).unwrap();
    std::fs::write(vault.join("Plain.md"), "plain").unwrap();

    // Not a Git repository, then one without a commit.
    let (code, err) = refused(&data, &vault, &["--allow-write", "--review-branch", "x"]);
    assert_eq!(code, Some(1), "{err}");
    assert!(err.contains("not a Git repository"), "{err}");
    git2::Repository::init(&vault).unwrap();
    let (code, err) = refused(&data, &vault, &["--allow-write", "--review-branch", "x"]);
    assert_eq!(code, Some(1), "{err}");
    assert!(err.contains("no commit"), "{err}");

    let repo = git_init(&vault);
    let head = repo.head().unwrap().peel_to_commit().unwrap();
    repo.branch("claude/work", &head, false).unwrap();
    repo.set_head("refs/heads/claude/work").unwrap();
    for (extra, says) in [
        (vec!["--review-branch", "x"], "needs --allow-write"),
        (
            vec!["--allow-write", "--allow-clip", "--review-branch", "x"],
            "--allow-clip",
        ),
        (vec!["--allow-write", "--review-branch", "a..b"], "valid"),
        (vec!["--allow-write", "--review-branch=work"], "checked-out"),
        (
            vec!["--allow-write", "--review-branch", "claude/work"],
            "checked-out",
        ),
        (vec!["--allow-write", "--review-branch"], "needs a value"),
    ] {
        let (code, err) = refused(&data, &vault, &extra);
        assert_eq!(code, Some(2), "{extra:?}: {err}");
        assert!(err.contains(says), "{extra:?}: {err}");
    }
    assert!(repo
        .find_branch("claude/x", git2::BranchType::Local)
        .is_err());
}

#[tokio::test(flavor = "multi_thread")]
async fn review_branch_commits_each_write_and_leaves_the_vault_alone() {
    let (_base, client, vault) = {
        // The repository must exist before the server starts.
        let base = TestDir::new("nixe-mcp-review-writes-");
        let (vault, data) = (base.join("vault"), base.join("data"));
        std::fs::create_dir_all(vault.join("Templates")).unwrap();
        std::fs::create_dir_all(&data).unwrap();
        std::fs::write(vault.join("Plain.md"), "plain").unwrap();
        std::fs::write(vault.join("Templates/Idea.md"), "# {{title}}\n").unwrap();
        std::fs::create_dir_all(vault.join(".obsidian")).unwrap();
        std::fs::write(
            vault.join(".obsidian/templates.json"),
            r#"{"folder": "Templates"}"#,
        )
        .unwrap();
        git_init(&vault);
        let transport =
            TokioChildProcess::new(Command::new(env!("CARGO_BIN_EXE_nixe")).configure(|cmd| {
                cmd.env("HOME", &data)
                    .env("XDG_DATA_HOME", &data)
                    .env("XDG_CONFIG_HOME", &data)
                    .env("APPDATA", &data)
                    .arg("mcp")
                    .arg("--vault")
                    .arg(&vault)
                    .args(["--allow-write", "--review-branch", "notes"]);
            }))
            .unwrap();
        let client = ().serve(transport).await.unwrap();
        (base, client, vault)
    };
    let repo = git2::Repository::open(&vault).unwrap();
    let head = repo.head().unwrap().target().unwrap();
    // The files of the vault; `.git/` gains the objects and the ref of the branch.
    let files = || -> Vec<String> {
        tree(&vault)
            .into_iter()
            .filter(|p| !p.starts_with(".git"))
            .collect()
    };
    let before = files();

    let created = call(
        &client,
        "create_note",
        json!({"title": "Fresh", "template": "Idea", "content": "body"}),
    )
    .await
    .unwrap();
    assert_eq!(created["path"], "Fresh.md");
    assert_eq!(created["branch"], "claude/notes");
    assert!(
        created["message"]
            .as_str()
            .unwrap()
            .contains("review in Nixe"),
        "{created}"
    );
    // The note exists on the branch only: its name is taken there, the read tools do not see it.
    let err = call(&client, "create_note", json!({"title": "Fresh"}))
        .await
        .unwrap_err();
    assert!(err.contains("exists"), "{err}");
    assert!(call(&client, "read_note", json!({"note": "Fresh"}))
        .await
        .is_err());

    let appended = call(
        &client,
        "append_note",
        json!({"note": "Fresh", "text": "more"}),
    )
    .await
    .unwrap();
    assert_eq!(appended["branch"], "claude/notes");
    let set = call(
        &client,
        "set_property",
        json!({"note": "Plain", "key": "status", "value": "done"}),
    )
    .await
    .unwrap();
    assert_eq!(set["branch"], "claude/notes");

    // Three commits on the branch, one per call, with the fallback author.
    let mut walk = repo.revwalk().unwrap();
    walk.push_ref("refs/heads/claude/notes").unwrap();
    walk.hide(head).unwrap();
    let commits: Vec<git2::Commit> = walk
        .map(|id| repo.find_commit(id.unwrap()).unwrap())
        .collect();
    let summaries: Vec<&str> = commits
        .iter()
        .map(|c| c.summary().unwrap().unwrap())
        .collect();
    assert_eq!(
        summaries,
        [
            "mcp: set_property Plain.md",
            "mcp: append_note Fresh.md",
            "mcp: create_note Fresh.md"
        ]
    );
    assert_eq!(commits[0].author().name().unwrap(), "Nixe MCP");
    assert_eq!(commits[0].author().email().unwrap(), "nixe-mcp@localhost");
    let tip = commits[0].tree().unwrap();
    let text = |rel: &str| {
        let blob = repo
            .find_blob(tip.get_path(Path::new(rel)).unwrap().id())
            .unwrap();
        String::from_utf8(blob.content().to_vec()).unwrap()
    };
    assert_eq!(text("Fresh.md"), "# Fresh\nbody\nmore\n");
    assert_eq!(text("Plain.md"), "---\nstatus: done\n---\nplain");

    // The working tree, `git status` and HEAD are as before.
    assert_eq!(files(), before);
    assert_eq!(
        std::fs::read_to_string(vault.join("Plain.md")).unwrap(),
        "plain"
    );
    assert_eq!(repo.statuses(None).unwrap().len(), 0);
    assert_eq!(repo.head().unwrap().target().unwrap(), head);
    assert_eq!(repo.head().unwrap().name().unwrap(), "refs/heads/main");
}
