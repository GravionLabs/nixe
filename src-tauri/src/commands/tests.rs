//! The list of the commands against the sources and the calls of the frontend.

use std::collections::BTreeSet;
use std::path::Path;

/// The registered commands of a source text: one entry per line of a handler list, with the
/// prefix `desktop ` for a `#[cfg(desktop)]` one and without the `commands::<topic>::` path.
fn entries(list: &str) -> BTreeSet<String> {
    let mut out = BTreeSet::new();
    let mut cfg = false;
    for line in list.lines() {
        let line = line.trim().trim_end_matches(',');
        if line == "#[cfg(desktop)]" {
            cfg = true;
        } else if !line.is_empty() && !line.starts_with("//") {
            let line = line
                .strip_prefix("commands::")
                .and_then(|rest| rest.split_once("::"))
                .map_or(line, |(_, name)| name);
            out.insert(format!("{}{line}", if cfg { "desktop " } else { "" }));
            cfg = false;
        }
    }
    out
}

/// The text of the bracket list that `open` starts, after the first `anchor`.
fn list_after<'a>(source: &'a str, anchor: &str, open: &str) -> &'a str {
    let from = source.find(anchor).expect("anchor") + anchor.len();
    let rest = &source[from..];
    let start = rest.find(open).expect("list") + open.len();
    let mut depth = 1;
    for (at, c) in rest[start..].char_indices() {
        match c {
            '[' => depth += 1,
            ']' => depth -= 1,
            _ => {}
        }
        if depth == 0 {
            return &rest[start..start + at];
        }
    }
    panic!("the list does not end")
}

fn expected(file: &str) -> BTreeSet<String> {
    file.lines().map(str::to_string).collect()
}

/// The list of the macro.
fn registered() -> BTreeSet<String> {
    entries(list_after(
        include_str!("mod.rs"),
        "macro_rules! command_handler",
        "generate_handler![",
    ))
}

#[test]
fn every_build_registers_the_commands_it_registered_before_the_split() {
    assert_eq!(registered(), expected(include_str!("handlers.debug.txt")));
    assert_eq!(registered(), expected(include_str!("handlers.release.txt")));
}

/// The names of the `invoke("…")` and `invoke<…>("…")` calls of a TypeScript source, not `plugin:…`.
fn invoked_names(source: &str) -> BTreeSet<String> {
    let mut out = BTreeSet::new();
    for (at, _) in source.match_indices("invoke") {
        let mut rest = &source[at + "invoke".len()..];
        if rest.starts_with('<') {
            let mut depth = 0;
            let end = rest.find(|c| {
                match c {
                    '<' => depth += 1,
                    '>' => depth -= 1,
                    _ => {}
                }
                depth == 0
            });
            rest = &rest[end.expect("the type argument does not end") + 1..];
        }
        let Some(args) = rest.strip_prefix('(') else {
            continue;
        };
        let name = args
            .trim_start()
            .strip_prefix('"')
            .and_then(|a| a.split_once('"'))
            .map(|(name, _)| name)
            .unwrap_or_else(|| panic!("invoke without a literal name: {args:.40}"));
        if !name.starts_with("plugin:") {
            out.insert(name.to_string());
        }
    }
    out
}

#[test]
fn every_command_the_frontend_backend_calls_is_in_the_release_build() {
    let dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("../src/app/core/file");
    let mut invoked = BTreeSet::new();
    for entry in std::fs::read_dir(dir).unwrap() {
        let path = entry.unwrap().path();
        let name = path.file_name().unwrap().to_string_lossy();
        if name.starts_with("backend-") && name.ends_with(".ts") && !name.ends_with(".spec.ts") {
            invoked.extend(invoked_names(&std::fs::read_to_string(&path).unwrap()));
        }
    }
    // The calls with a nested and with no type argument are read.
    assert!(invoked.contains("link_colors") && invoked.contains("locations_list"));
    let release: BTreeSet<&str> = include_str!("handlers.release.txt")
        .lines()
        .map(|line| line.rsplit([' ', ':']).next().unwrap())
        .collect();
    let missing: Vec<_> = invoked
        .iter()
        .filter(|name| !release.contains(name.as_str()))
        .collect();
    assert!(missing.is_empty(), "not in the release build: {missing:?}");
}

fn command_functions(dir: &Path, out: &mut BTreeSet<String>) {
    command_declarations(dir, &mut |name, _| {
        out.insert(name.to_string());
    });
}

/// Calls `found` with the name of every `#[tauri::command]` function below `dir` and whether
/// it is declared `async`.
fn command_declarations(dir: &Path, found: &mut dyn FnMut(&str, bool)) {
    for entry in std::fs::read_dir(dir).unwrap() {
        let path = entry.unwrap().path();
        if path.is_dir() {
            command_declarations(&path, found);
        } else if path.extension().is_some_and(|e| e == "rs") {
            let text = std::fs::read_to_string(&path).unwrap();
            let mut pending = false;
            for line in text.lines().map(str::trim) {
                if line == "#[tauri::command]" {
                    pending = true;
                } else if pending && line.contains("fn ") {
                    let (head, after) = line.split_once("fn ").unwrap();
                    let name = after.split(['(', '<']).next().unwrap();
                    found(name, head.split_whitespace().any(|word| word == "async"));
                    pending = false;
                }
            }
        }
    }
}

/// Tauri runs a command without `async` on the main thread: these walk or rewrite the vault
/// and froze the window on a large one (#1647), the index reads froze it while typing a search
/// (#1659).
#[test]
fn the_commands_that_walk_the_vault_are_async() {
    let walking = [
        "search_notes",
        "notes",
        "note_meta",
        "backlinks",
        "related_notes",
        "notes_by_property",
        "properties",
        "tags",
        "tag_tree",
        "vault_health",
        "rename_path",
        "trash_path",
        "list_vault_files",
        "relink_preview",
        "extract_preview",
        "extract_text",
        "merge_preview",
        "merge_note",
        "rename_role_folder",
        "rename_tag",
        "export_site",
    ];
    let mut declared = std::collections::BTreeMap::new();
    command_declarations(
        &Path::new(env!("CARGO_MANIFEST_DIR")).join("src"),
        &mut |name, is_async| {
            declared.insert(name.to_string(), is_async);
        },
    );
    let blocking: Vec<_> = walking
        .iter()
        .filter(|name| declared.get(**name) != Some(&true))
        .collect();
    assert!(blocking.is_empty(), "not async: {blocking:?}");
}

#[test]
fn a_command_function_is_registered() {
    let mut functions = BTreeSet::new();
    command_functions(
        &Path::new(env!("CARGO_MANIFEST_DIR")).join("src"),
        &mut functions,
    );
    let registered = registered();
    let names: BTreeSet<&str> = registered
        .iter()
        .map(|e| e.rsplit(['/', ' ', ':']).next().unwrap())
        .collect();
    let missing: Vec<_> = functions
        .iter()
        .filter(|f| !names.contains(f.as_str()))
        .collect();
    assert!(missing.is_empty(), "not registered: {missing:?}");
}
