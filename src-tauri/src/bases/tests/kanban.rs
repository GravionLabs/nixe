//! The `kanban` view: its settings, its columns (the groups) and the covers of its cards.

use super::*;

/// A scanned index of some projects.
fn projects() -> (TestDir, Connection) {
    let dir = TestDir::new("nixe-bases-kanban-");
    let vault = dir.join("vault");
    fs::create_dir_all(&vault).unwrap();
    for (name, front) in [
        ("Atlas", "status: Done\nowner: Ada\ncover: '#ff8800'"),
        ("Beacon", "status: Planned"),
        ("Comet", "status: Planned"),
        ("Drift", "owner: Bo"),
    ] {
        fs::write(
            vault.join(format!("{name}.md")),
            format!("---\n{front}\n---\n"),
        )
        .unwrap();
    }
    let mut conn = index::open(&dir.join("index.sqlite")).unwrap();
    index::scan(&mut conn, &vault, |_| {}).unwrap();
    (dir, conn)
}

fn kanban_view(conn: &Connection, keys: &str) -> Result<BaseResult, String> {
    query_now(conn, &format!("views:\n  - type: kanban\n{keys}"), None)
}

/// The value and the size of each group, in their order.
fn columns(result: &BaseResult) -> Vec<(serde_json::Value, usize)> {
    let grouping = result.grouping.as_ref().unwrap();
    grouping
        .groups
        .iter()
        .map(|g| (g.value.value.clone(), g.rows))
        .collect()
}

#[test]
fn a_kanban_view_gives_its_settings_with_defaults_and_bounds() {
    let (_dir, conn) = projects();
    let settings =
        |keys: &str| serde_json::to_value(kanban_view(&conn, keys).unwrap().kanban).unwrap();
    let defaults = json!({
        "image": false, "imageFit": "cover", "imageAspectRatio": 1.0, "columnWidth": 260.0
    });
    assert_eq!(settings(""), defaults);
    assert_eq!(
        settings("    columnWidth:\n    image: ''\n    imageFit:\n"),
        defaults
    );
    assert_eq!(
        settings("    image: cover\n    imageFit: contain\n    imageAspectRatio: 0.5\n    columnWidth: 300\n"),
        json!({ "image": true, "imageFit": "contain", "imageAspectRatio": 0.5, "columnWidth": 300.0 })
    );
    assert_eq!(settings("    columnWidth: 1\n")["columnWidth"], 150.0);
    assert_eq!(settings("    columnWidth: 9000\n")["columnWidth"], 800.0);
}

#[test]
fn a_wrong_kanban_setting_is_an_error_that_names_the_key() {
    let (_dir, conn) = projects();
    for (keys, name) in [
        ("    columnWidth: wide\n", "`columnWidth`"),
        ("    columnWidth: -10\n", "`columnWidth`"),
        ("    image: [a]\n", "`image`"),
        ("    imageFit: stretch\n", "`imageFit`"),
        ("    imageAspectRatio: 0\n", "`imageAspectRatio`"),
    ] {
        let error = kanban_view(&conn, keys).unwrap_err();
        assert!(error.contains(name), "{keys}: {error}");
    }
    // Another view type ignores the width.
    let table = query_now(
        &conn,
        "views:\n  - type: table\n    columnWidth: wide\n",
        None,
    )
    .unwrap();
    assert!(table.kanban.is_none());
}

#[test]
fn the_columns_are_the_groups_with_no_value_last() {
    let (_dir, conn) = projects();
    let result = kanban_view(&conn, "    groupBy: { property: status, direction: ASC }\n").unwrap();
    assert_eq!(
        columns(&result),
        [
            (json!("Done"), 1),
            (json!("Planned"), 2),
            (serde_json::Value::Null, 1)
        ]
    );
}

#[test]
fn group_order_places_the_columns_keeps_empty_ones_and_the_limit_counts_cards() {
    let (_dir, conn) = projects();
    let keys = "    groupBy: { property: status, direction: ASC }\n    \
                groupOrder: [Planned, In progress, Done, null]\n    \
                sort: [{ property: file.name, direction: DESC }]\n    limit: 3\n";
    let result = kanban_view(&conn, keys).unwrap();
    assert_eq!(
        columns(&result),
        [
            (json!("Planned"), 2),
            (json!("In progress"), 0),
            (json!("Done"), 0),
            (serde_json::Value::Null, 1)
        ]
    );
    let paths: Vec<&str> = result.rows.iter().map(|r| r.path.as_str()).collect();
    assert_eq!(paths, ["Comet.md", "Beacon.md", "Drift.md"]);
}

#[test]
fn without_group_by_there_is_no_grouping_and_the_covers_are_those_of_cards() {
    let (_dir, conn) = projects();
    let result = kanban_view(&conn, "    image: cover\n    filters: owner == \"Ada\"\n").unwrap();
    assert!(result.grouping.is_none() && result.cards.is_none());
    assert_eq!(result.rows.len(), 1);
    assert_eq!(
        result.rows[0].cover,
        Some(BaseCover::Color("#ff8800".into()))
    );
}

#[test]
fn every_view_of_the_kanban_fixture_is_answered() {
    let (_dir, conn) = projects();
    let source = fs::read_to_string(
        std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../fixtures/bases/kanban.base"),
    )
    .unwrap();
    let all = views(&source).unwrap();
    assert_eq!(all.len(), 2);
    for (index, view) in all.iter().enumerate() {
        let result = query(&conn, &source, Some(index), None, None, 0).unwrap();
        assert_eq!(view.kind, "kanban");
        assert!(
            result.kanban.is_some() && !result.rows.is_empty(),
            "{view:?}"
        );
        assert!(result.unsupported.is_empty(), "{:?}", result.unsupported);
    }
}
