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

/// An index of notes with the `v` each frontmatter has, one note per entry.
fn notes_with(values: &[(&str, &str)]) -> (TestDir, Connection) {
    let dir = TestDir::new("nixe-bases-kanban-write-");
    let vault = dir.join("vault");
    fs::create_dir_all(&vault).unwrap();
    for (name, front) in values {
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

/// What a card gets that is moved to each group, as the frontend reads it; `"absent"` when the
/// field is not there.
fn writes(result: &BaseResult) -> Vec<serde_json::Value> {
    let grouping = serde_json::to_value(&result.grouping).unwrap();
    grouping["groups"]
        .as_array()
        .unwrap()
        .iter()
        .map(|g| g.get("write").cloned().unwrap_or(json!("absent")))
        .collect()
}

#[test]
fn a_group_names_the_value_to_write_as_its_first_note_has_it() {
    for (value, written) in [
        ("3", json!(3)),
        ("1.5", json!(1.5)),
        ("true", json!(true)),
        ("'3'", json!("3")),
        ("2024-05-01", json!("2024-05-01")),
        // The heading shows such a date in another notation.
        ("2024-05-01T10:30:00", json!("2024-05-01T10:30:00")),
        ("[a, 2]", json!(["a", 2])),
        ("'[[Atlas]]'", json!("[[Atlas]]")),
        ("{ a: 1 }", json!("absent")),
        ("[{ a: 1 }]", json!("absent")),
        ("9007199254740993", json!("absent")),
    ] {
        let (_dir, conn) = notes_with(&[("A", &format!("v: {value}")), ("B", "w: 1")]);
        let result = kanban_view(&conn, "    groupBy: { property: note.v }\n").unwrap();
        assert_eq!(
            result.grouping.as_ref().unwrap().property.as_deref(),
            Some("v")
        );
        assert_eq!(writes(&result), [written, json!(null)], "{value}");
    }
}

#[test]
fn the_first_shown_note_gives_the_spelling_and_an_empty_group_takes_its_entry() {
    let (_dir, conn) = notes_with(&[("A", "v: 3"), ("B", "V: '3'"), ("C", "v: ''")]);
    let keys = "    groupBy: { property: v }\n    \
                groupOrder: [3, 4, [x], { a: 1 }, null]\n    \
                sort: [{ property: file.name, direction: DESC }]\n";
    let result = kanban_view(&conn, keys).unwrap();
    assert_eq!(
        writes(&result),
        [
            json!("3"),
            json!(4),
            json!(["x"]),
            json!("absent"),
            json!(null)
        ]
    );
}

#[test]
fn a_board_grouped_by_a_formula_or_a_file_field_names_nothing_to_write() {
    let (_dir, conn) = projects();
    for property in ["formula.s", "file.folder", "file.name"] {
        let source = format!(
            "formulas:\n  s: status\nviews:\n  - type: kanban\n    groupBy: {{ property: {property} }}\n"
        );
        let result = query_now(&conn, &source, None).unwrap();
        assert_eq!(result.grouping.as_ref().unwrap().property, None);
        assert!(writes(&result).iter().all(|w| w == "absent"), "{property}");
    }
}
