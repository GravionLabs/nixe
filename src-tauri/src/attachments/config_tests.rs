//! The attachment folder of `.nixe/config.json` (#1621): `attachments.folder`, also relative to
//! the note, over the role `attachments` and `.obsidian/app.json`.

use super::*;
use crate::test_dir::TestDir;

fn tmp(name: &str) -> TestDir {
    TestDir::new(&format!("nixe-attach-{name}-"))
}

fn setting(root: &Path, json: &str) {
    fs::create_dir_all(root.join(".obsidian")).unwrap();
    fs::write(root.join(".obsidian/app.json"), json).unwrap();
}

fn nixe(root: &Path, json: &str) {
    fs::create_dir_all(root.join(".nixe")).unwrap();
    fs::write(root.join(config::SOURCE), json).unwrap();
}

#[test]
fn the_folder_of_the_config_follows_the_note_and_wins_over_the_role() {
    let root = tmp("nixe-relative");
    setting(&root, r#"{"attachmentFolderPath":"Obsidian"}"#);
    nixe(
        &root,
        r#"{"folders":{"attachments":"Assets"},"attachments":{"folder":"./"}}"#,
    );
    assert_eq!(attachment_folder(&root, "Notes/Deep"), "Notes/Deep");
    assert_eq!(attachment_folder(&root, ""), "");
    assert_eq!(
        attachment_setting(&root),
        Some(("./".to_string(), config::SOURCE))
    );
    nixe(&root, r#"{"attachments":{"folder":"./files/"}}"#);
    assert_eq!(attachment_folder(&root, "Notes"), "Notes/files");
    assert_eq!(attachment_folder(&root, ""), "files");
    nixe(&root, r#"{"attachments":{"folder":"/Media/"}}"#);
    assert_eq!(attachment_folder(&root, "Notes"), "Media");
}

#[test]
fn a_config_folder_outside_the_vault_is_ignored() {
    let root = tmp("nixe-outside");
    for folder in ["./../x", "../x", "./sub/../../x", "C:/x"] {
        nixe(
            &root,
            &format!(
                r#"{{"folders":{{"attachments":"Assets"}},"attachments":{{"folder":"{folder}"}}}}"#
            ),
        );
        assert_eq!(attachment_folder(&root, "Notes"), "Assets", "{folder}");
    }
}
