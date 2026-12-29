//! The `tasks` subcommand against a vault of tasks in a temp directory (#1946).

use std::path::Path;

use nixe_lib::cli::{execute, CliError};
use serde_json::{json, Value};

use super::cli::data_dir;
use crate::test_dir::TestDir;

/// A scratch directory with a vault of tasks in `vault/`.
fn task_vault(name: &str) -> TestDir {
    let base = data_dir(name);
    for (path, text) in [
        (
            "Work/Plan.md",
            "---\ntags: [Project/Nixe]\n---\n- [ ] Write it\n\n## Later\n\nAbout #idea.\n- [x] Read it #urgent\n- [ ] Call back #Urgent/now\n",
        ),
        ("Home.md", "# Home\n- [ ] \u{dc}BUNG machen #\u{dc}ben\n- [/] half\n"),
        ("Workshop.md", "no tasks, #urgent\n"),
        ("Templates/Day.md", "- [ ] from the template\n"),
        ("Templates2/Day.md", "- [ ] kept\n"),
        (".nixe/config.json", r#"{"templates":{"folder":"Templates"}}"#),
    ] {
        let file = base.join("vault").join(path);
        std::fs::create_dir_all(file.parent().unwrap()).unwrap();
        std::fs::write(file, text).unwrap();
    }
    base
}

fn tasks(base: &Path, args: &[&str]) -> Result<String, CliError> {
    let args: Vec<String> = ["tasks"]
        .iter()
        .chain(args)
        .map(|a| a.to_string())
        .collect();
    let mut out = Vec::new();
    execute(&args, &base.join("vault"), &base.join("data"), &mut out)?;
    Ok(String::from_utf8(out).unwrap())
}

const HOME: &str = "Home.md:2  [ ] \u{dc}BUNG machen #\u{dc}ben\n";
const KEPT: &str = "Templates2/Day.md:1  [ ] kept\n";
const WRITE: &str = "Work/Plan.md:4  [ ] Write it\n";
const READ: &str = "Work/Plan.md:9  [x] Read it #urgent\n";
const CALL: &str = "Work/Plan.md:10  [ ] Call back #Urgent/now\n";

#[test]
fn tasks_prints_the_open_tasks_and_with_done_all() {
    let base = task_vault("tasks");
    assert_eq!(
        tasks(&base, &[]).unwrap(),
        [HOME, KEPT, WRITE, CALL].concat()
    );
    assert_eq!(
        tasks(&base, &["--done"]).unwrap(),
        [HOME, KEPT, WRITE, READ, CALL].concat()
    );
}

#[test]
fn tasks_json_shape() {
    let base = task_vault("tasks-json");
    let got: Value =
        serde_json::from_str(&tasks(&base, &["--path", "Work/", "--done", "--json"]).unwrap())
            .unwrap();
    let row = |line: u32, text: &str, done: bool, heading: Value| {
        let mark = if done { "x" } else { " " };
        json!({"path": "Work/Plan.md", "title": "Plan", "line": line, "text": text, "done": done,
            "heading": heading, "source": format!("- [{mark}] {text}")})
    };
    assert_eq!(
        got,
        json!([
            row(4, "Write it", false, Value::Null),
            row(9, "Read it #urgent", true, json!("Later")),
            row(10, "Call back #Urgent/now", false, json!("Later")),
        ])
    );
    assert_eq!(tasks(&base, &["nothing", "--json"]).unwrap(), "[]\n");
}

/// A vault where each option alone excludes some task, and only the one done task in `Work/`
/// that matches all four options is kept.
fn option_vault(name: &str) -> TestDir {
    let base = data_dir(name);
    for (path, text) in [
        (
            "Work/Plan.md",
            // line 1: only the text `read` excludes it; line 2: only `--tag`; line 3: kept.
            "- [x] Write it #urgent\n- [x] Read later\n- [x] Read it #urgent\n",
        ),
        // only `--path` excludes it
        ("Home.md", "- [x] Read home #urgent\n"),
    ] {
        let file = base.join("vault").join(path);
        std::fs::create_dir_all(file.parent().unwrap()).unwrap();
        std::fs::write(file, text).unwrap();
    }
    base
}

#[test]
fn tasks_hands_every_option_to_the_filter() {
    let base = option_vault("tasks-options");
    let got: Value = serde_json::from_str(
        &tasks(
            &base,
            &[
                "read", "--tag", "urgent", "--path", "./Work/", "--done", "--json",
            ],
        )
        .unwrap(),
    )
    .unwrap();
    assert_eq!(
        got,
        json!([{"path": "Work/Plan.md", "title": "Plan", "line": 3, "text": "Read it #urgent",
            "done": true, "heading": Value::Null, "source": "- [x] Read it #urgent"}])
    );
    assert_eq!(
        tasks(
            &base,
            &["read", "--tag", "urgent", "--path", "./Work/", "--done"]
        )
        .unwrap(),
        "Work/Plan.md:3  [x] Read it #urgent\n"
    );
}

#[test]
fn tasks_refuses_several_vaults_like_backlinks() {
    let base = task_vault("tasks-roots");
    let vaults = ["--vault", ".", "--vault", "Work"];
    let Err(CliError::Usage(message)) = tasks(&base, &vaults) else {
        panic!("not a usage error");
    };
    assert_eq!(
        message,
        "`tasks` works on one vault; only search, notes and tags cover several"
    );
}
