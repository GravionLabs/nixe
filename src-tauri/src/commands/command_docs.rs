//! The command tables of `docs/backend/tauri-commands.md` follow `handlers.release.txt`.

use std::collections::BTreeSet;

/// The backticked names in the first column of the tables of a Markdown text.
fn table_commands(markdown: &str) -> BTreeSet<&str> {
    markdown
        .lines()
        .filter_map(|line| line.strip_prefix('|')?.split('|').next())
        .flat_map(|cell| cell.split('`').skip(1).step_by(2))
        .collect()
}

#[test]
fn only_the_first_column_of_a_table_counts() {
    let text = "Call `prose`.\n| Command | Purpose |\n|---|---|\n| `a` / `b` | like `c` |\n";
    assert_eq!(table_commands(text), BTreeSet::from(["a", "b"]));
    assert!(table_commands("").is_empty());
}

#[test]
fn the_command_tables_of_the_docs_list_the_release_commands() {
    let documented = table_commands(include_str!("../../../docs/backend/tauri-commands.md"));
    let release: BTreeSet<&str> = include_str!("handlers.release.txt")
        .lines()
        .map(|line| line.rsplit([' ', ':']).next().unwrap())
        .collect();
    let missing: Vec<_> = release.difference(&documented).collect();
    let unknown: Vec<_> = documented.difference(&release).collect();
    assert!(
        missing.is_empty() && unknown.is_empty(),
        "docs/backend/tauri-commands.md: no row for {missing:?}, not registered {unknown:?}"
    );
}
