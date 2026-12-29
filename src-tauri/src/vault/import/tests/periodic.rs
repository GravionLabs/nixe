//! The tests of the import from the community plugin Periodic Notes.

use super::*;

fn periodic(root: &Path, content: &str) {
    let dir = root.join(".obsidian/plugins/periodic-notes");
    fs::create_dir_all(&dir).unwrap();
    fs::write(dir.join("data.json"), content).unwrap();
}

const PERIODIC_SOURCE: &str = ".obsidian/plugins/periodic-notes/data.json";

const RELEASED: &str = r#"{
    "showGettingStartedBanner": false,
    "daily": {"enabled": true, "format": "DD.MM.YYYY", "folder": "Days", "template": "T/Day.md"},
    "weekly": {"enabled": true, "format": "GGGG-[W]WW", "folder": "/Weeks/", "template": "T/Week.md"},
    "monthly": {"enabled": true, "format": "YYYY/MM", "folder": "Months", "template": "T/Month"},
    "yearly": {"enabled": true, "folder": "Years"}
}"#;

fn released_sections() -> Value {
    json!({
        "schemaVersion": 2,
        "daily": {"folder": "Days", "format": "DD.MM.YYYY", "template": "T/Day.md"},
        "weekly": {"folder": "Weeks", "format": "GGGG-[W]WW", "template": "T/Week.md"},
        "monthly": {"folder": "Months", "format": "YYYY/MM", "template": "T/Month"}
    })
}

#[test]
fn the_released_shape_of_periodic_notes_is_imported_and_read_back() {
    let root = vault("periodic-released");
    periodic(&root, RELEASED);
    let report = import_obsidian(&root);
    assert_eq!(report.written, [SOURCE]);
    assert_eq!(report.sources, [PERIODIC_SOURCE]);
    assert!(report.warnings.is_empty(), "{report:?}");
    assert_eq!(config(&root), released_sections());
    let read = super::super::config::Config::load(&root);
    assert_eq!(read.weekly_folder().as_deref(), Some("Weeks"));
    assert_eq!(read.monthly_format().as_deref(), Some("YYYY/MM"));
    assert_eq!(
        fs::read_to_string(root.join(PERIODIC_SOURCE)).unwrap(),
        RELEASED
    );
}

#[test]
fn the_active_calendar_set_of_the_beta_counts_else_the_first() {
    let sets = r#""calendarSets": [
        {"id": "a", "week": {"enabled": true, "folder": "A"}},
        {"id": "b",
         "day": {"enabled": true, "folder": "D", "templatePath": "T/D.md"},
         "week": {"enabled": true, "format": "gggg-ww", "folder": "B", "templatePath": "T/W.md"},
         "month": {"enabled": true, "folder": "M", "templatePath": "T/M.md"}}
    ]"#;
    let b = json!({
        "schemaVersion": 2,
        "daily": {"folder": "D", "template": "T/D.md"},
        "weekly": {"folder": "B", "format": "gggg-ww", "template": "T/W.md"},
        "monthly": {"folder": "M", "template": "T/M.md"}
    });
    let first = json!({"schemaVersion": 2, "weekly": {"folder": "A"}});
    for (active, expected) in [
        (r#""activeCalendarSet": "b","#, &b),
        (r#""activeCalendarSet": "gone","#, &first),
        ("", &first),
    ] {
        let root = vault("periodic-beta");
        periodic(&root, &format!("{{{active}{sets}}}"));
        let report = import_obsidian(&root);
        assert_eq!(report.sources, [PERIODIC_SOURCE], "{active}");
        assert_eq!(&config(&root), expected, "{active}");
    }
}

#[test]
fn a_period_that_is_off_or_sets_nothing_and_an_empty_value_write_nothing() {
    for content in [
        "{}",
        r#"{"showGettingStartedBanner": true}"#,
        r#"{"calendarSets": []}"#,
        r#"{"weekly": {"enabled": false, "folder": "W"}, "monthly": {"folder": "M"}, "daily": null}"#,
        r#"{"weekly": {"enabled": true, "format": " ", "folder": "", "template": ""}}"#,
    ] {
        let root = vault("periodic-off");
        periodic(&root, content);
        assert_eq!(import_obsidian(&root), ImportReport::default(), "{content}");
        assert!(!root.join(".nixe").exists(), "{content}");
    }
    let root = vault("periodic-empty-key");
    periodic(
        &root,
        r#"{"weekly": {"enabled": true, "format": "", "folder": "W"}}"#,
    );
    import_obsidian(&root);
    assert_eq!(
        config(&root),
        json!({"schemaVersion": 2, "weekly": {"folder": "W"}})
    );
}

#[test]
fn a_folder_or_template_of_periodic_notes_outside_the_vault_is_left_out() {
    let root = vault("periodic-outside");
    periodic(
        &root,
        r#"{"weekly": {"enabled": true, "format": "gggg", "folder": "../Out", "template": "C:/T.md"},
            "monthly": {"enabled": true, "folder": "M", "template": "a/../../T"}}"#,
    );
    import_obsidian(&root);
    assert_eq!(
        config(&root),
        json!({"schemaVersion": 2, "weekly": {"format": "gggg"}, "monthly": {"folder": "M"}})
    );
}

#[test]
fn daily_notes_json_wins_over_the_daily_note_of_periodic_notes() {
    for (daily, folders, section) in [
        (r#"{"folder": "Core"}"#, json!({"journal": "Core"}), None),
        (
            r#"{"format": "YYYY"}"#,
            Value::Null,
            Some(json!({"format": "YYYY"})),
        ),
        (
            r#"{"folder": "", "format": ""}"#,
            Value::Null,
            Some(json!({"folder": "Days", "format": "DD.MM.YYYY", "template": "T/Day.md"})),
        ),
    ] {
        let root = vault("periodic-daily");
        obsidian(&root, "daily-notes.json", daily);
        periodic(&root, RELEASED);
        let report = import_obsidian(&root);
        let json = config(&root);
        assert_eq!(json["folders"], folders, "{daily}");
        assert_eq!(json.get("daily"), section.as_ref(), "{daily}");
        assert_eq!(json["weekly"]["folder"], "Weeks", "{daily}");
        assert!(report.sources.contains(&PERIODIC_SOURCE.to_string()));
    }
}

#[test]
fn a_periodic_notes_file_that_cannot_be_used_is_a_warning_and_the_rest_is_imported() {
    for content in [
        "{nope",
        "[1]",
        r#"{"weekly": "on"}"#,
        r#"{"calendarSets": {}}"#,
        r#"{"calendarSets": [1]}"#,
        r#"{"calendarSets": [{"id": "a", "month": []}]}"#,
    ] {
        let root = vault("periodic-broken");
        obsidian(&root, "templates.json", r#"{"folder":"Templates"}"#);
        periodic(&root, content);
        let report = import_obsidian(&root);
        assert_eq!(report.warnings.len(), 1, "{content}");
        assert!(report.warnings[0].contains(PERIODIC_SOURCE), "{content}");
        assert_eq!(report.sources, [".obsidian/templates.json"], "{content}");
        assert_eq!(
            config(&root),
            json!({"schemaVersion": 2, "folders": {"templates": "Templates"}}),
            "{content}"
        );
    }
}

#[test]
fn periodic_notes_do_not_change_an_existing_config() {
    let root = vault("periodic-existing");
    periodic(&root, RELEASED);
    write_config(&root, r#"{"schemaVersion":2}"#);
    assert_eq!(import_obsidian(&root), ImportReport::default());
    assert_eq!(
        fs::read_to_string(root.join(SOURCE)).unwrap(),
        r#"{"schemaVersion":2}"#
    );
}
