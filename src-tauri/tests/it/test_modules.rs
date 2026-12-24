//! The `mod tests` declarations below `src/` (#1703, #1701).
//!
//! The iOS and Android workflows skip a pull request whose changes below `src-tauri/` are only test
//! code (`src/**/tests/**`, `src/**/tests.rs`). That holds only while such a file is never compiled
//! into the app: every `mod tests` declaration sits under `#[cfg(test)]`. This test replaces the
//! vitest check of `src/testing/mobile-workflow-paths.spec.ts`, so the frontend tests need not run
//! for a change of the crate's sources.

use std::path::{Path, PathBuf};

fn rust_files(dir: &Path, found: &mut Vec<PathBuf>) {
    for entry in std::fs::read_dir(dir).expect("the source folder is readable") {
        let path = entry.expect("a readable entry").path();
        if path.is_dir() {
            rust_files(&path, found);
        } else if path.extension().is_some_and(|ext| ext == "rs") {
            found.push(path);
        }
    }
}

/// `mod tests;` or `mod tests {` with an optional visibility (`pub`, `pub(crate)`), as the first
/// item on the line.
fn declares_tests(line: &str) -> bool {
    let mut rest = line.trim_start();
    if let Some(after) = rest.strip_prefix("pub") {
        let after = match after.strip_prefix('(') {
            Some(inner) => match inner.find(')') {
                Some(close) => &inner[close + 1..],
                None => return false,
            },
            None => after,
        };
        if !after.starts_with(char::is_whitespace) {
            return false;
        }
        rest = after.trim_start();
    }
    rest.strip_prefix("mod tests")
        .is_some_and(|after| matches!(after.trim_start().chars().next(), Some(';' | '{')))
}

/// The nearest non-blank line before the declaration is `#[cfg(test` or `#[cfg(all(test`.
fn under_cfg_test(lines: &[&str], at: usize) -> bool {
    lines[..at]
        .iter()
        .rev()
        .find(|line| !line.trim().is_empty())
        .is_some_and(|line| {
            let attr = line.trim();
            ["#[cfg(test", "#[cfg(all(test"].iter().any(|prefix| {
                attr.strip_prefix(prefix).is_some_and(|rest| {
                    !rest.starts_with(|c: char| c.is_alphanumeric() || c == '_')
                })
            })
        })
}

/// The declarations of a source text that are not under `#[cfg(test)]`, as 1-based line numbers,
/// and the number of all declarations.
fn unguarded(text: &str) -> (Vec<usize>, usize) {
    let lines: Vec<&str> = text.split('\n').collect();
    let mut count = 0;
    let mut bad = Vec::new();
    for (i, line) in lines.iter().enumerate() {
        if !declares_tests(line) {
            continue;
        }
        count += 1;
        if !under_cfg_test(&lines, i) {
            bad.push(i + 1);
        }
    }
    (bad, count)
}

#[test]
fn every_mod_tests_declaration_below_src_is_under_cfg_test() {
    let root = Path::new(env!("CARGO_MANIFEST_DIR"));
    let mut files = Vec::new();
    rust_files(&root.join("src"), &mut files);
    let mut declarations = 0;
    let mut bad = Vec::new();
    for file in files {
        let text = std::fs::read_to_string(&file).expect("a readable source file");
        let (lines, count) = unguarded(&text);
        declarations += count;
        let name = file
            .strip_prefix(root)
            .unwrap_or(&file)
            .display()
            .to_string();
        bad.extend(lines.into_iter().map(|line| format!("{name}:{line}")));
    }
    assert!(
        bad.is_empty(),
        "mod tests without #[cfg(test)] before it: {bad:?}"
    );
    // The crate has at least as many as when the check was written; zero would mean a broken scan.
    assert!(declarations >= 13, "found only {declarations} declarations");
}

#[test]
fn recognizes_the_forms_of_a_declaration() {
    for line in [
        "mod tests;",
        "mod tests {",
        "    pub mod tests;",
        "pub(crate) mod tests {",
        "pub(super)  mod tests ;",
    ] {
        assert!(declares_tests(line), "{line}");
    }
    for line in [
        "mod tests_support;",
        "mod test;",
        "// mod tests;",
        "use tests;",
        "pubmod tests;",
        "mod testsx {",
    ] {
        assert!(!declares_tests(line), "{line}");
    }
}

#[test]
fn accepts_cfg_test_and_cfg_all_test_with_blank_lines_between() {
    assert_eq!(unguarded("#[cfg(test)]\nmod tests;\n"), (vec![], 1));
    assert_eq!(
        unguarded("#[cfg(all(test, unix))]\n\nmod tests {\n}\n"),
        (vec![], 1)
    );
}

#[test]
fn reports_a_declaration_without_cfg_test_by_its_line() {
    let text =
        "fn f() {}\nmod tests;\n#[cfg(testing)]\nmod tests {}\n#[cfg(not(test))]\nmod tests;\n";
    assert_eq!(unguarded(text), (vec![2, 4, 6], 3));
    assert_eq!(unguarded("mod tests;\n"), (vec![1], 1));
}
