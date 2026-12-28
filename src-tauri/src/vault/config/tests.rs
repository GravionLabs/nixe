//! Reading the configuration: the roles, the sections and the layout.

use std::fs;

use super::test_support::vault;
use super::*;

#[test]
fn links_archive_reads_the_known_formats() {
    let archive = |config: Option<&str>| Config::load(&vault("archive", config)).links_archive();
    assert!(archive(None).is_empty());
    assert!(archive(Some(r#"{"links":{}}"#)).is_empty());
    assert!(archive(Some(r#"{"links":{"archive":"html"}}"#)).is_empty());
    assert_eq!(
        archive(Some(
            r#"{"links":{"archive":["html","pdf","html","gif",3,"screenshot"]}}"#
        )),
        vec!["html", "pdf", "screenshot"]
    );
}

#[test]
fn a_role_that_is_set_resolves_in_both_forms() {
    let root = vault(
        "roles",
        Some(
            r#"{"folders":{"templates":"Vorlagen","journal":{"path":"Tage/","description":"daily"}}}"#,
        ),
    );
    let config = Config::load(&root);
    assert_eq!(config.template_folder().as_deref(), Some("Vorlagen"));
    assert_eq!(config.daily_folder().as_deref(), Some("Tage"));
}

#[test]
fn a_missing_role_resolves_to_none() {
    let root = vault("missing", Some(r#"{"folders":{"inbox":"Inbox"}}"#));
    let config = Config::load(&root);
    assert_eq!(config.new_note_folder().as_deref(), Some("Inbox"));
    assert_eq!(config.template_folder(), None);
    assert_eq!(config.attachment_folder(), None);
    assert_eq!(config.daily_folder(), None);
}

#[test]
fn a_role_outside_the_vault_is_rejected() {
    let root = vault(
        "outside",
        Some(
            r#"{"folders":{"templates":"../Other","attachments":"C:/Users","journal":"a/../../b","inbox":{"path":"..","description":"x"}}}"#,
        ),
    );
    let config = Config::load(&root);
    assert_eq!(config.template_folder(), None);
    assert_eq!(config.attachment_folder(), None);
    assert_eq!(config.daily_folder(), None);
    assert_eq!(config.new_note_folder(), None);
    assert!(config.folders().is_empty());
}

#[test]
fn the_specific_key_wins_over_the_role() {
    let root = vault(
        "specific",
        Some(
            r#"{"folders":{"templates":"A","journal":"B","inbox":"C"},
                "templates":{"folder":"T"},"daily":{"folder":"D"},"newNotes":{"folder":"N"}}"#,
        ),
    );
    let config = Config::load(&root);
    assert_eq!(config.template_folder().as_deref(), Some("T"));
    assert_eq!(config.daily_folder().as_deref(), Some("D"));
    assert_eq!(config.new_note_folder().as_deref(), Some("N"));
}

#[test]
fn an_invalid_file_reads_as_missing() {
    for text in ["{ not json", "[1]", "\"x\""] {
        let root = vault("invalid", Some(text));
        let config = Config::load(&root);
        assert_eq!(config.layout(), Layout::default(), "{text}");
    }
    let root = vault("absent", None);
    assert_eq!(Config::load(&root).layout(), Layout::default());
}

#[test]
fn language_folders_and_files_are_given_on_with_own_roles() {
    let root = vault(
        "layout",
        Some(
            r#"{"language":"de","folders":{"exams":"Prüfungen","vault-inbox":{"path":"In","description":"loose notes","color":"red"}},
                "files":{"profile":"Me/Profile.md"}}"#,
        ),
    );
    let layout = layout(&root);
    assert_eq!(layout.language.as_deref(), Some("de"));
    assert_eq!(layout.folders["exams"].path, "Prüfungen");
    assert_eq!(layout.folders["exams"].description, None);
    assert_eq!(
        layout.folders["vault-inbox"].description.as_deref(),
        Some("loose notes")
    );
    assert_eq!(layout.files["profile"].path, "Me/Profile.md");
}

#[test]
fn inbox_convert_defaults_to_true_and_reads_false() {
    let read = |config: Option<&str>| Config::load(&vault("convert", config)).inbox_convert();
    assert!(read(None));
    assert!(read(Some(r#"{"inbox":{}}"#)));
    assert!(read(Some(r#"{"inbox":{"convert":true}}"#)));
    assert!(!read(Some(r#"{"inbox":{"convert":false}}"#)));
    assert!(
        !layout(&vault(
            "convert-layout",
            Some(r#"{"inbox":{"convert":false}}"#)
        ))
        .inbox_convert
    );
    assert!(Layout::default().inbox_convert);
}

#[test]
fn an_invalid_inbox_convert_counts_as_true() {
    for text in [
        r#"{"inbox":{"convert":"no"}}"#,
        r#"{"inbox":{"convert":0}}"#,
        r#"{"inbox":{"convert":null}}"#,
        r#"{"inbox":"off"}"#,
    ] {
        assert!(
            Config::load(&vault("convert-bad", Some(text))).inbox_convert(),
            "{text}"
        );
    }
}

#[test]
fn a_folder_that_two_roles_share_gets_one_role_and_the_layout_marks_a_missing_folder() {
    let root = vault(
        "two",
        Some(r#"{"folders":{"inbox":"In","archive":"In","exams":"Gone"}}"#),
    );
    fs::create_dir_all(root.join("In")).unwrap();
    // A hand-written file with two roles on one folder: a third one is refused.
    assert!(set_folder_role(&root, "In", "projects", None, false).is_err());
    assert!(remove_folder_role(&root, "In").unwrap());
    let layout = layout(&root);
    assert_eq!(layout.folders.len(), 1);
    assert!(layout.folders["exams"].missing);
    fs::create_dir_all(root.join("Gone")).unwrap();
    assert!(!super::layout(&root).folders["exams"].missing);
}
