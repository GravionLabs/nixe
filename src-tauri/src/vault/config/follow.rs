//! What follows a rename or move inside the vault: the path comparison and the path settings of
//! `.nixe/config.json`. The roles and the link colors are in the parent module.

use serde_json::{Map, Value};

use super::{note_relative, vault_path};

/// `path` after `from` became `to`; `None` when `path` is neither `from` nor below it.
pub(super) fn moved_path(path: &str, from: &str, to: &str) -> Option<String> {
    if path == from {
        return Some(to.to_string());
    }
    let rest = path.strip_prefix(from)?.strip_prefix('/')?;
    Some(format!("{to}/{rest}"))
}

/// The settings that name a folder of the vault; a rename or move updates them.
const FOLDER_SETTINGS: &[(&str, &str)] = &[
    ("daily", "folder"),
    ("newNotes", "folder"),
    ("templates", "folder"),
    ("attachments", "folder"),
];

/// Lets the path settings of `json` follow: [`FOLDER_SETTINGS`] and `daily.template`, a file that
/// may be named without `.md`. A value relative to the note, one outside the vault and one that
/// does not match stay as written. Returns how many were changed.
pub(super) fn follow_path_settings(json: &mut Map<String, Value>, from: &str, to: &str) -> usize {
    let mut changed = 0;
    let template = std::iter::once((("daily", "template"), true));
    let folders = FOLDER_SETTINGS.iter().map(|&setting| (setting, false));
    for ((section, key), is_file) in folders.chain(template) {
        let Some(value) = json.get_mut(section).and_then(|s| s.get_mut(key)) else {
            continue;
        };
        let Some(raw) = value.as_str().filter(|raw| note_relative(raw).is_none()) else {
            continue;
        };
        let Some(mut path) = vault_path(raw).ok().flatten() else {
            continue;
        };
        // As `daily::new_text` reads it: the file is the value with `.md`.
        let bare = is_file && !path.to_lowercase().ends_with(".md");
        if bare {
            path.push_str(".md");
        }
        let Some(mut moved) = moved_path(&path, from, to) else {
            continue;
        };
        if bare && moved.to_lowercase().ends_with(".md") {
            moved.truncate(moved.len() - ".md".len());
        }
        *value = Value::String(moved);
        changed += 1;
    }
    changed
}

#[cfg(test)]
mod tests {
    use std::fs;
    use std::path::Path;

    use serde_json::Value;

    use super::super::{rename_roles, SOURCE};
    use crate::test_dir::TestDir;

    fn vault(name: &str, config: Option<&str>) -> TestDir {
        let root = TestDir::new(&format!("nixe-config-follow-{name}-"));
        fs::create_dir_all(root.join(".nixe")).unwrap();
        if let Some(text) = config {
            fs::write(root.join(SOURCE), text).unwrap();
        }
        root
    }

    fn on_disk(root: &Path) -> String {
        fs::read_to_string(root.join(SOURCE)).unwrap()
    }

    fn read_json(root: &Path) -> Value {
        serde_json::from_str(&on_disk(root)).unwrap()
    }

    /// The value of `section.key` in the file.
    fn setting(root: &Path, section: &str, key: &str) -> String {
        read_json(root)[section][key].as_str().unwrap().to_string()
    }

    /// The five path settings, each on the folder `Old` or below it.
    fn path_settings_follow(section: &str, key: &str) {
        for (value, from, to, expected) in [
            ("Old", "Old", "New", "New"),
            ("/Old/Sub/", "Old", "Area/New", "Area/New/Sub"),
            ("Old/Sub", "Old/Sub", "Sub", "Sub"),
        ] {
            let text = format!(r#"{{"{section}":{{"{key}":"{value}"}}}}"#);
            let root = vault("path-setting", Some(&text));
            fs::create_dir_all(root.join(to)).unwrap();
            // `daily.template` names a file: its value is a file below the folder.
            if key == "template" && value.trim_matches('/') == from {
                assert_eq!(rename_roles(&root, from, to).unwrap(), 0);
                assert_eq!(on_disk(&root), text);
                continue;
            }
            assert_eq!(rename_roles(&root, from, to).unwrap(), 1, "{value}");
            assert_eq!(setting(&root, section, key), expected, "{value}");
        }
    }

    #[test]
    fn a_rename_updates_the_daily_template() {
        path_settings_follow("daily", "template");
    }

    #[test]
    fn a_rename_updates_the_daily_folder() {
        path_settings_follow("daily", "folder");
    }

    #[test]
    fn a_rename_updates_the_folder_of_new_notes() {
        path_settings_follow("newNotes", "folder");
    }

    #[test]
    fn a_rename_updates_the_template_folder() {
        path_settings_follow("templates", "folder");
    }

    #[test]
    fn a_rename_updates_the_attachment_folder() {
        path_settings_follow("attachments", "folder");
    }

    #[test]
    fn a_renamed_template_file_updates_the_daily_template_with_and_without_md() {
        for (value, to, expected) in [
            ("T/Daily.md", "T/Day.md", "T/Day.md"),
            ("T/Daily", "T/Day.md", "T/Day"),
            ("T/Daily", "Other/Day.MD", "Other/Day"),
        ] {
            let text = format!(r#"{{"daily":{{"template":"{value}"}}}}"#);
            let root = vault("template-file", Some(&text));
            assert_eq!(rename_roles(&root, "T/Daily.md", to).unwrap(), 1, "{value}");
            assert_eq!(setting(&root, "daily", "template"), expected, "{value}");
        }
    }

    #[test]
    fn a_value_relative_to_the_note_stays() {
        let text = r#"{"attachments":{"folder":"./files"},"newNotes":{"folder":"./files"},"templates":{"folder":"."},"daily":{"folder":"./files","template":"./files/Daily"}}"#;
        let root = vault("relative", Some(text));
        assert_eq!(rename_roles(&root, "files", "media").unwrap(), 0);
        assert_eq!(on_disk(&root), text);
    }

    #[test]
    fn path_settings_keep_unknown_keys_the_order_and_what_does_not_match() {
        let root = vault(
            "settings-order",
            Some(
                r#"{"zeta":1,"daily":{"template":"Old/Daily","future":"Old","folder":"Older"},"templates":{"folder":"Old"},"attachments":{"folder":5},"newNotes":"Old"}"#,
            ),
        );
        assert_eq!(rename_roles(&root, "Old", "New").unwrap(), 2);
        assert_eq!(
            serde_json::to_string(&read_json(&root)).unwrap(),
            r#"{"zeta":1,"daily":{"template":"New/Daily","future":"Old","folder":"Older"},"templates":{"folder":"New"},"attachments":{"folder":5},"newNotes":"Old"}"#
        );
    }

    #[test]
    fn the_daily_note_is_created_from_its_template_after_the_rename() {
        let root = vault(
            "daily-after-rename",
            Some(r#"{"daily":{"folder":"Journal","template":"Templates/Daily"}}"#),
        );
        fs::create_dir_all(root.join("Templates")).unwrap();
        fs::write(root.join("Templates/Daily.md"), "from the template\n").unwrap();
        fs::rename(root.join("Templates"), root.join("Vorlagen")).unwrap();
        rename_roles(&root, "Templates", "Vorlagen").unwrap();
        let now = chrono::DateTime::parse_from_rfc3339("2026-03-02T09:00:00+01:00").unwrap();
        let mut out = Vec::new();
        crate::daily::run(&root, Some("x"), now, &mut out).unwrap();
        let note = fs::read_to_string(root.join("Journal/2026-03-02.md")).unwrap();
        assert!(note.starts_with("from the template\n"), "{note}");
    }
}
