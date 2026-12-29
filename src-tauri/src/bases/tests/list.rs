//! The `list` view: its settings, and that it is answered like a table.

use super::*;

/// A scanned index of some books.
fn books() -> (TestDir, Connection) {
    let dir = TestDir::new("nixe-bases-list-");
    let vault = dir.join("vault");
    fs::create_dir_all(&vault).unwrap();
    for (name, front) in [
        ("Dune", "author: Herbert\nrating: 5\nstatus: done"),
        ("Emma", "author: Austen\nstatus: open"),
        ("Walden", "rating: 3\nstatus: done"),
    ] {
        fs::write(
            vault.join(format!("{name}.md")),
            format!("---\ntags: [book]\n{front}\n---\n"),
        )
        .unwrap();
    }
    let mut conn = index::open(&dir.join("index.sqlite")).unwrap();
    index::scan(&mut conn, &vault, |_| {}).unwrap();
    (dir, conn)
}

fn list_view(conn: &Connection, keys: &str) -> Result<BaseResult, String> {
    query_now(conn, &format!("views:\n  - type: list\n{keys}"), None)
}

#[test]
fn a_list_view_gives_its_settings_with_defaults() {
    let (_dir, conn) = books();
    let settings = |keys: &str| serde_json::to_value(list_view(&conn, keys).unwrap().list).unwrap();
    let defaults = json!({ "markers": "bullet", "indentProperties": false, "separator": "," });
    assert_eq!(settings(""), defaults);
    assert_eq!(
        settings("    markers: ''\n    indentProperties:\n    separator:\n"),
        defaults
    );
    assert_eq!(
        settings("    markers: number\n    indentProperties: true\n    separator: ' | '\n"),
        json!({ "markers": "number", "indentProperties": true, "separator": " | " })
    );
    assert_eq!(settings("    markers: none\n")["markers"], "none");
}

#[test]
fn a_wrong_list_setting_is_an_error_that_names_the_key() {
    let (_dir, conn) = books();
    for (keys, name) in [
        ("    markers: dash\n", "`markers`"),
        ("    markers: 1\n", "`markers`"),
        ("    indentProperties: yes please\n", "`indentProperties`"),
        ("    separator: [a]\n", "`separator`"),
    ] {
        let error = list_view(&conn, keys).unwrap_err();
        assert!(error.contains(name), "{keys}: {error}");
        // Other view types ignore the keys.
        for kind in ["table", "cards"] {
            let source = format!("views:\n  - type: {kind}\n{keys}");
            let result = query_now(&conn, &source, None).unwrap();
            assert!(result.list.is_none(), "{kind} {keys}");
        }
    }
}

#[test]
fn a_list_view_is_filtered_sorted_grouped_and_limited_like_a_table() {
    let (_dir, conn) = books();
    let keys = "    filters: rating != 1\n    order: [file.name, author]\n    \
                sort: [{ property: file.name, direction: DESC }]\n    \
                groupBy: { property: status, direction: ASC }\n    groupOrder: [open, done]\n    \
                limit: 2\n";
    let answer = |kind: &str| {
        let source = format!("filters: file.hasTag(\"book\")\nviews:\n  - type: {kind}\n{keys}");
        query_now(&conn, &source, None).unwrap()
    };
    let (list, table) = (answer("list"), answer("table"));
    assert_eq!(list.columns, table.columns);
    assert_eq!(list.rows, table.rows);
    assert_eq!(list.grouping, table.grouping);
    assert_eq!(list.rows.len(), 2);
    let sizes: Vec<usize> = list
        .grouping
        .unwrap()
        .groups
        .iter()
        .map(|g| g.rows)
        .collect();
    assert_eq!(sizes, [1, 1]);
}

#[test]
fn every_view_of_the_list_fixture_is_answered() {
    let (_dir, conn) = books();
    let source = fs::read_to_string(
        std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../fixtures/bases/list.base"),
    )
    .unwrap();
    let all = views(&source).unwrap();
    assert_eq!(all.len(), 3);
    for (index, view) in all.iter().enumerate() {
        let result = query(&conn, &source, Some(index), None, None, 0).unwrap();
        assert_eq!(view.kind, "list");
        assert!(result.list.is_some() && !result.rows.is_empty(), "{view:?}");
        assert!(result.unsupported.is_empty(), "{:?}", result.unsupported);
    }
}
