use super::*;
use crate::test_dir::TestDir;

fn vault(name: &str) -> TestDir {
    let root = TestDir::new(&format!("nixe-import-{name}-"));
    fs::create_dir_all(root.join(".obsidian")).unwrap();
    root
}

fn obsidian(root: &Path, name: &str, content: &str) {
    fs::write(root.join(".obsidian").join(name), content).unwrap();
}

fn config(root: &Path) -> Value {
    serde_json::from_str(&fs::read_to_string(root.join(SOURCE)).unwrap()).unwrap()
}

const APP: &str =
    r#"{"newFileLocation":"folder","newFileFolderPath":"/Inbox/","attachmentFolderPath":"Assets"}"#;

#[test]
fn imports_every_file_as_roles() {
    let root = vault("all");
    obsidian(&root, "app.json", APP);
    obsidian(
        &root,
        "templates.json",
        r#"{"folder":"Templates","dateFormat":"YYYY"}"#,
    );
    obsidian(
        &root,
        "daily-notes.json",
        r#"{"folder":"Journal","format":"YYYY-MM-DD","template":"Templates/Daily"}"#,
    );
    obsidian(&root, "bookmarks.json", r#"{"items":[]}"#);
    let report = import_obsidian(&root);
    assert_eq!(report.written, [SOURCE, BOOKMARKS]);
    assert_eq!(
        report.sources,
        [
            ".obsidian/app.json",
            ".obsidian/templates.json",
            ".obsidian/daily-notes.json",
            ".obsidian/bookmarks.json"
        ]
    );
    assert!(report.warnings.is_empty());
    assert_eq!(
        config(&root),
        json!({
            "schemaVersion": 2,
            "folders": {
                "attachments": "Assets",
                "inbox": "Inbox",
                "templates": "Templates",
                "journal": "Journal"
            },
            "daily": {"format": "YYYY-MM-DD", "template": "Templates/Daily"}
        })
    );
    assert_eq!(
        fs::read_to_string(root.join(BOOKMARKS)).unwrap(),
        r#"{"items":[]}"#
    );
    assert!(!root.join(".nixe/.config.json.nixe-tmp").exists());
}

#[test]
fn the_imported_config_is_read_back_by_the_reader() {
    let root = vault("readback");
    obsidian(&root, "app.json", APP);
    obsidian(
        &root,
        "daily-notes.json",
        r#"{"folder":"Journal","format":"YYYY"}"#,
    );
    import_obsidian(&root);
    let config = super::super::config::Config::load(&root);
    assert_eq!(config.new_note_folder().as_deref(), Some("Inbox"));
    assert_eq!(config.attachment_folder().as_deref(), Some("Assets"));
    assert_eq!(config.daily_folder().as_deref(), Some("Journal"));
    assert_eq!(config.daily_format().as_deref(), Some("YYYY"));
}

#[test]
fn only_the_files_that_are_present_are_imported() {
    let root = vault("some");
    obsidian(&root, "templates.json", r#"{"folder":"Templates"}"#);
    let report = import_obsidian(&root);
    assert_eq!(report.written, [SOURCE]);
    assert_eq!(report.sources, [".obsidian/templates.json"]);
    assert_eq!(
        config(&root),
        json!({"schemaVersion": 2, "folders": {"templates": "Templates"}})
    );
    assert!(!root.join(BOOKMARKS).exists());
}

#[test]
fn the_date_and_time_formats_of_templates_are_not_imported() {
    let root = vault("template-formats");
    obsidian(
        &root,
        "templates.json",
        r#"{"dateFormat":"YYYY","timeFormat":"HH"}"#,
    );
    let report = import_obsidian(&root);
    assert!(report.written.is_empty());
    assert!(report.sources.is_empty());
    assert!(!root.join(SOURCE).exists());
}

#[test]
fn only_the_bookmarks_are_copied_without_settings() {
    let root = vault("bookmarks");
    obsidian(&root, "bookmarks.json", r#"{"items":[]}"#);
    let report = import_obsidian(&root);
    assert_eq!(report.written, [BOOKMARKS]);
    assert!(!root.join(SOURCE).exists());
}

#[test]
fn nothing_to_import_writes_nothing() {
    let root = vault("none");
    obsidian(
        &root,
        "app.json",
        r#"{"newFileLocation":"root","attachmentFolderPath":"/","newLinkFormat":"odd"}"#,
    );
    assert_eq!(import_obsidian(&root), ImportReport::default());
    assert!(!root.join(".nixe").exists());
}

#[test]
fn link_format_current_folder_and_a_note_relative_attachment_folder_are_imported() {
    let root = vault("new-keys");
    obsidian(
        &root,
        "app.json",
        r#"{"newLinkFormat":"relative","newFileLocation":"current","attachmentFolderPath":"./files/"}"#,
    );
    let report = import_obsidian(&root);
    assert_eq!(report.written, [SOURCE]);
    assert_eq!(report.sources, [".obsidian/app.json"]);
    assert_eq!(
        config(&root),
        json!({
            "schemaVersion": 2,
            "newNotes": {"linkFormat": "relative", "location": "current"},
            "attachments": {"folder": "./files"}
        })
    );
    // What was imported is what the readers give.
    assert_eq!(
        super::super::relink::link_format(&root),
        super::super::relink::LinkFormat::Relative
    );
    assert_eq!(
        crate::fileops::new_note_location_sourced(&root),
        (
            crate::fileops::NewNoteLocation {
                location: "current".into(),
                folder: String::new()
            },
            SOURCE
        )
    );
    assert_eq!(
        crate::attachments::attachment_folder(&root, "Notes"),
        "Notes/files"
    );
}

#[test]
fn the_folder_of_the_note_is_imported_as_dot_slash() {
    for value in [".", "./", r".\\"] {
        let root = vault("dot");
        obsidian(
            &root,
            "app.json",
            &format!(r#"{{"attachmentFolderPath":"{value}"}}"#),
        );
        import_obsidian(&root);
        assert_eq!(
            config(&root),
            json!({"schemaVersion": 2, "attachments": {"folder": "./"}}),
            "{value}"
        );
    }
}

#[test]
fn a_vault_without_obsidian_is_left_alone() {
    let root = vault("noobsidian");
    fs::remove_dir_all(root.join(".obsidian")).unwrap();
    assert_eq!(import_obsidian(&root), ImportReport::default());
    assert!(!root.join(".nixe").exists());
}

fn write_config(root: &Path, text: &str) {
    fs::create_dir_all(root.join(".nixe")).unwrap();
    fs::write(root.join(SOURCE), text).unwrap();
}

#[test]
fn an_existing_config_of_version_1_is_topped_up_once_and_keeps_its_keys() {
    let root = vault("topup");
    obsidian(
        &root,
        "app.json",
        r#"{"newLinkFormat":"absolute","newFileLocation":"current","attachmentFolderPath":"./att"}"#,
    );
    obsidian(&root, "bookmarks.json", r#"{"items":[]}"#);
    obsidian(&root, "templates.json", r#"{"folder":"Other"}"#);
    write_config(
        &root,
        r#"{"language":"de","schemaVersion":1,"newNotes":{"zeta":1},"future":true}"#,
    );
    let report = import_obsidian(&root);
    assert_eq!(report.written, [SOURCE]);
    assert_eq!(report.sources, [".obsidian/app.json"]);
    let json = config(&root);
    assert_eq!(
        json,
        json!({
            "language": "de",
            "schemaVersion": 2,
            "newNotes": {"zeta": 1, "linkFormat": "absolute", "location": "current"},
            "future": true,
            "attachments": {"folder": "./att"}
        })
    );
    let keys: Vec<_> = json.as_object().unwrap().keys().cloned().collect();
    assert_eq!(
        keys,
        [
            "language",
            "schemaVersion",
            "newNotes",
            "future",
            "attachments"
        ]
    );
    // The bookmarks and the other files are not imported into an existing vault config.
    assert!(!root.join(BOOKMARKS).exists());
    // Once: a later change in Obsidian is not taken over.
    obsidian(&root, "app.json", r#"{"newLinkFormat":"relative"}"#);
    let before = fs::read_to_string(root.join(SOURCE)).unwrap();
    assert_eq!(import_obsidian(&root), ImportReport::default());
    assert_eq!(fs::read_to_string(root.join(SOURCE)).unwrap(), before);
}

#[test]
fn the_top_up_never_changes_what_the_config_decides() {
    let root = vault("topup-decided");
    obsidian(
        &root,
        "app.json",
        r#"{"newLinkFormat":"absolute","newFileLocation":"current","attachmentFolderPath":"./att"}"#,
    );
    write_config(
        &root,
        r#"{"folders":{"inbox":"In","attachments":"Files"},"newNotes":{"linkFormat":"shortest"}}"#,
    );
    let report = import_obsidian(&root);
    assert!(report.written.is_empty(), "{report:?}");
    assert_eq!(
        config(&root),
        json!({
            "folders": {"inbox": "In", "attachments": "Files"},
            "newNotes": {"linkFormat": "shortest"},
            "schemaVersion": 2
        })
    );
}

#[test]
fn a_config_of_version_2_an_invalid_one_or_one_without_app_json_is_never_touched() {
    for text in [
        r#"{"schemaVersion":2}"#,
        r#"{"schemaVersion":3,"language":"de"}"#,
        r#"{"schemaVersion":"one"}"#,
        "{ nope",
        "[1]",
    ] {
        let root = vault("topup-keep");
        obsidian(&root, "app.json", r#"{"newLinkFormat":"relative"}"#);
        write_config(&root, text);
        assert_eq!(import_obsidian(&root), ImportReport::default(), "{text}");
        assert_eq!(fs::read_to_string(root.join(SOURCE)).unwrap(), text);
    }
    let root = vault("topup-noapp");
    obsidian(&root, "bookmarks.json", r#"{"items":[]}"#);
    write_config(&root, r#"{"language":"de"}"#);
    assert_eq!(import_obsidian(&root), ImportReport::default());
    assert_eq!(
        fs::read_to_string(root.join(SOURCE)).unwrap(),
        r#"{"language":"de"}"#
    );
    assert!(!root.join(BOOKMARKS).exists());
}

#[test]
fn existing_bookmarks_are_kept() {
    let root = vault("keepbookmarks");
    obsidian(&root, "templates.json", r#"{"folder":"T"}"#);
    obsidian(&root, "bookmarks.json", r#"{"items":[]}"#);
    fs::create_dir_all(root.join(".nixe")).unwrap();
    fs::write(root.join(BOOKMARKS), "mine").unwrap();
    let report = import_obsidian(&root);
    assert_eq!(report.written, [SOURCE]);
    assert_eq!(fs::read_to_string(root.join(BOOKMARKS)).unwrap(), "mine");
}

#[test]
fn an_invalid_source_is_a_warning_and_the_others_are_imported() {
    let root = vault("invalid");
    obsidian(&root, "app.json", "{nope");
    obsidian(&root, "templates.json", r#"{"folder":"Templates"}"#);
    obsidian(&root, "bookmarks.json", "[[");
    let report = import_obsidian(&root);
    assert_eq!(report.written, [SOURCE]);
    assert_eq!(report.warnings.len(), 2);
    assert!(report.warnings[0].contains("app.json"));
    assert!(report.warnings[1].contains("bookmarks.json"));
    assert!(!root.join(BOOKMARKS).exists());
}

#[test]
fn obsidian_is_never_changed() {
    let root = vault("readonly-source");
    obsidian(&root, "app.json", APP);
    let before = fs::read_to_string(root.join(".obsidian/app.json")).unwrap();
    import_obsidian(&root);
    assert_eq!(
        fs::read_to_string(root.join(".obsidian/app.json")).unwrap(),
        before
    );
    let mut names: Vec<_> = fs::read_dir(root.join(".obsidian"))
        .unwrap()
        .map(|e| e.unwrap().file_name())
        .collect();
    names.sort();
    assert_eq!(names, ["app.json"]);
}

#[test]
fn a_folder_outside_the_vault_is_not_imported() {
    let root = vault("outside");
    obsidian(
        &root,
        "app.json",
        r#"{"attachmentFolderPath":"./../files","newFileLocation":"folder","newFileFolderPath":"../Out"}"#,
    );
    obsidian(&root, "templates.json", r#"{"folder":"C:/Templates"}"#);
    assert_eq!(import_obsidian(&root), ImportReport::default());
}

#[cfg(unix)]
#[test]
fn a_read_only_vault_is_a_warning_and_writes_nothing() {
    use std::os::unix::fs::PermissionsExt;
    let root = vault("readonly");
    obsidian(&root, "templates.json", r#"{"folder":"Templates"}"#);
    let mode = fs::metadata(&root).unwrap().permissions();
    fs::set_permissions(&root, fs::Permissions::from_mode(0o555)).unwrap();
    // Running as root ignores the mode; the check only holds where it applies.
    let enforced = fs::create_dir(root.join("probe")).is_err();
    let report = import_obsidian(&root);
    fs::set_permissions(&root, mode).unwrap();
    if enforced {
        assert!(report.written.is_empty());
        assert_eq!(report.warnings.len(), 1);
        assert!(report.warnings[0].contains(SOURCE));
        assert!(!root.join(".nixe").exists());
    }
}
