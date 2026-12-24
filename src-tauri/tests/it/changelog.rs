//! The changelog that git-cliff writes: `cliff.toml` produces `CHANGELOG.md` (#1601).
//!
//! Each change appears once, under its version. The changelog commit of a release
//! (`docs: update CHANGELOG.md for vX [skip ci]`) and the bodies of squash merges are not entries.

use std::collections::HashSet;

fn repo_file(name: &str) -> String {
    std::fs::read_to_string(format!("{}/../{name}", env!("CARGO_MANIFEST_DIR")))
        .unwrap_or_else(|error| panic!("{name} is readable: {error}"))
}

/// The version of every `## [x.y.z] — date` header, in file order. `[Unreleased]` has none.
fn versions(changelog: &str) -> Vec<(u64, u64, u64)> {
    changelog
        .lines()
        .filter_map(|line| line.strip_prefix("## ["))
        .filter_map(|rest| rest.split(']').next())
        .filter_map(|version| {
            let parts: Vec<u64> = version
                .split('.')
                .map(|part| part.parse().ok())
                .collect::<Option<_>>()?;
            match parts.as_slice() {
                [major, minor, patch] => Some((*major, *minor, *patch)),
                _ => None,
            }
        })
        .collect()
}

#[test]
fn the_changelog_commit_of_a_release_is_no_entry() {
    let changelog = repo_file("CHANGELOG.md");
    let entries: Vec<&str> = changelog
        .lines()
        .filter(|line| line.contains("Update CHANGELOG.md for v"))
        .collect();
    assert!(
        entries.is_empty(),
        "the changelog commit must not be an entry: {entries:?}"
    );
}

#[test]
fn a_change_appears_once_within_its_version() {
    let changelog = repo_file("CHANGELOG.md");
    let mut seen = HashSet::new();
    let mut version = String::from("(before the first version)");
    for line in changelog.lines() {
        if let Some(rest) = line.strip_prefix("## [") {
            version = rest.split(']').next().unwrap_or_default().to_owned();
            seen.clear();
        } else if line.starts_with("- ") {
            assert!(
                seen.insert(line),
                "the entry repeats inside [{version}]: {line}"
            );
        }
    }
}

#[test]
fn versions_are_listed_newest_first() {
    let changelog = repo_file("CHANGELOG.md");
    let versions = versions(&changelog);
    assert!(!versions.is_empty(), "the changelog has versions");
    let mut sorted = versions.clone();
    sorted.sort_unstable_by(|a, b| b.cmp(a));
    assert_eq!(versions, sorted);
}

#[test]
fn cliff_skips_the_changelog_commit_before_the_documentation_parser() {
    let config = repo_file("cliff.toml");
    let skip = config
        .lines()
        .position(|line| {
            line.contains("\"^docs: update CHANGELOG\"") && line.contains("skip = true")
        })
        .expect("cliff.toml skips the changelog commit");
    let documentation = config
        .lines()
        .position(|line| line.contains("message = \"^doc\""))
        .expect("cliff.toml groups documentation");
    assert!(
        skip < documentation,
        "the skip parser must match before the ^doc parser"
    );
}

#[test]
fn cliff_reads_no_body_of_a_commit_and_splits_no_squash_body() {
    let config = repo_file("cliff.toml");
    assert!(
        !config.lines().any(|line| line.contains("{ body =")),
        "no commit parser may group by the body: squash bodies list other commits"
    );
    assert!(
        config
            .lines()
            .any(|line| line.trim() == "split_commits = false"),
        "a squash body must not be split into entries"
    );
}
