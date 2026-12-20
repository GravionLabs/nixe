//! Guard of ADR 0007 (#1674): Nixe reads no vault settings from `.obsidian/` anymore. A string
//! literal that starts with `.obsidian` in the code (tests left out) is only allowed in the files
//! below; a new one elsewhere fails this test.

use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};

/// The files of `src/` that may name `.obsidian`, with the reason.
const ALLOWED: &[(&str, &str)] = &[
    (
        "vault/import.rs",
        "the import of .obsidian/ into .nixe/ (ADR 0007)",
    ),
    (
        "vault/mod.rs",
        "vault detection (find_vault_root) and SKIPPED_DIRS",
    ),
    ("workspace.rs", "vault detection (RootKind::Obsidian)"),
    (
        "vault/composer.rs",
        "refuses a target inside .obsidian/; reads nothing",
    ),
];

/// The code of a Rust file without its comment lines and its `#[cfg(test)]` items.
fn code_lines(text: &str) -> Vec<(usize, &str)> {
    let mut out = Vec::new();
    let mut lines = text.lines().enumerate().peekable();
    while let Some((n, line)) = lines.next() {
        let trimmed = line.trim();
        if trimmed.starts_with("//") {
            continue;
        }
        if trimmed.starts_with("#[cfg(test)]") {
            // Skip the item: up to its `;`, or its block until the braces balance.
            let mut depth = 0i32;
            let mut opened = false;
            for (_, item) in lines.by_ref() {
                depth += item.matches('{').count() as i32 - item.matches('}').count() as i32;
                opened |= item.contains('{');
                if (opened && depth <= 0) || (!opened && item.trim_end().ends_with(';')) {
                    break;
                }
            }
            continue;
        }
        out.push((n + 1, line));
    }
    out
}

/// The lines of `text` that name `.obsidian` in a string literal.
fn reads(text: &str) -> Vec<usize> {
    code_lines(text)
        .into_iter()
        .filter(|(_, line)| line.contains("\".obsidian"))
        .map(|(n, _)| n)
        .collect()
}

fn rust_files(dir: &Path, out: &mut Vec<PathBuf>) {
    for entry in fs::read_dir(dir).expect("src/ is readable").flatten() {
        let path = entry.path();
        let name = entry.file_name().to_string_lossy().into_owned();
        if path.is_dir() {
            if name != "tests" {
                rust_files(&path, out);
            }
        } else if name.ends_with(".rs") && name != "tests.rs" && !name.ends_with("_tests.rs") {
            out.push(path);
        }
    }
}

#[test]
fn no_code_outside_the_allowed_places_names_obsidian() {
    let src = Path::new(env!("CARGO_MANIFEST_DIR")).join("src");
    let mut files = Vec::new();
    rust_files(&src, &mut files);
    let mut found: BTreeMap<String, Vec<usize>> = BTreeMap::new();
    for file in files {
        let text = fs::read_to_string(&file).unwrap();
        let lines = reads(&text);
        if !lines.is_empty() {
            let rel = file
                .strip_prefix(&src)
                .unwrap()
                .to_string_lossy()
                .replace('\\', "/");
            found.insert(rel, lines);
        }
    }
    let new: Vec<_> = found
        .iter()
        .filter(|(file, _)| !ALLOWED.iter().any(|(allowed, _)| allowed == file))
        .collect();
    assert!(
        new.is_empty(),
        "Nixe reads no settings from .obsidian/ (ADR 0007); move the value into .nixe/config.json: {new:?}"
    );
    for (allowed, reason) in ALLOWED {
        assert!(
            found.contains_key(*allowed),
            "{allowed} names .obsidian no more ({reason}); remove it from ALLOWED"
        );
    }
}

#[test]
fn the_guard_sees_a_new_read_and_skips_comments_and_tests() {
    let text = r#"//! Reads `.obsidian/app.json` no more.
fn folder(root: &Path) -> String {
    fs::read_to_string(root.join(".obsidian").join("app.json")).unwrap()
}

#[cfg(test)]
mod tests;

#[cfg(test)]
mod inline {
    fn setup(root: &Path) {
        fs::create_dir_all(root.join(".obsidian")).unwrap();
    }
}

const APP: &str = ".obsidian/app.json";
"#;
    assert_eq!(reads(text), [3, 16]);
}
