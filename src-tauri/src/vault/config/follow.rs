//! What follows a rename or move inside the vault: the path comparison, the paths of the roles and
//! the path settings of `.nixe/config.json`. The link colors follow in `link_colors`.

use std::path::Path;

use serde_json::{Map, Value};

use super::link_colors::{follow_link_colors, links_folder_in};
use super::write::save;
use super::{load_for_write, note_relative, vault_path, Entry, SOURCE};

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
    ("weekly", "folder"),
    ("monthly", "folder"),
    ("newNotes", "folder"),
    ("templates", "folder"),
    ("attachments", "folder"),
];

/// The settings that name a template: a file that may be named without `.md`.
const TEMPLATE_SETTINGS: &[(&str, &str)] = &[
    ("daily", "template"),
    ("weekly", "template"),
    ("monthly", "template"),
];

/// Lets the path settings of `json` follow: [`FOLDER_SETTINGS`] and [`TEMPLATE_SETTINGS`]. A value relative to the note, one outside the vault and one that
/// does not match stay as written. Returns how many were changed.
pub(super) fn follow_path_settings(json: &mut Map<String, Value>, from: &str, to: &str) -> usize {
    let mut changed = 0;
    let templates = TEMPLATE_SETTINGS.iter().map(|&setting| (setting, true));
    let folders = FOLDER_SETTINGS.iter().map(|&setting| (setting, false));
    for ((section, key), is_file) in folders.chain(templates) {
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

/// Follows the rename or move of `from` to `to` (vault-relative): the path of every role in
/// `folders` and `files` that is `from` or below it becomes the path under `to`, so do the path
/// settings (`folder` and `template` of `daily`, `weekly` and `monthly`, `newNotes.folder`,
/// `templates.folder`, `attachments.folder`), and the keys of `links.colors` follow their folders. Returns how many
/// were changed; the file is not written when none is.
pub fn rename_roles(root: &Path, from: &str, to: &str) -> Result<usize, String> {
    let (Ok(Some(from)), Ok(Some(to))) = (vault_path(from), vault_path(to)) else {
        return Ok(0);
    };
    let mut json = match load_for_write(root) {
        Ok(json) => json,
        // Without a readable file there is nothing to follow.
        Err(_) if !root.join(SOURCE).exists() => return Ok(0),
        Err(e) => return Err(e),
    };
    let links_before = links_folder_in(&json);
    let mut changed = 0;
    for section in ["folders", "files"] {
        let Some(Value::Object(entries)) = json.get_mut(section) else {
            continue;
        };
        for value in entries.values_mut() {
            let Some(mut entry) = Entry::from_value(value) else {
                continue;
            };
            let Some(current) = vault_path(&entry.path).ok().flatten() else {
                continue;
            };
            if let Some(moved) = moved_path(&current, &from, &to) {
                entry.path = moved;
                *value = entry.to_value();
                changed += 1;
            }
        }
    }
    changed += follow_path_settings(&mut json, &from, &to);
    let links_after = links_folder_in(&json);
    changed += follow_link_colors(
        &mut json,
        (&links_before, &links_after),
        (&from, &to),
        root.join(&to).is_dir(),
    );
    if changed > 0 {
        save(root, json)?;
    }
    Ok(changed)
}

#[cfg(test)]
mod tests {
    use std::fs;
    use std::path::Path;

    use serde_json::Value;

    use super::super::test_support::keys;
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

    /// The path settings, each on the folder `Old` or below it.
    fn path_settings_follow(section: &str, key: &str) {
        for (value, from, to, expected) in [
            ("Old", "Old", "New", "New"),
            ("/Old/Sub/", "Old", "Area/New", "Area/New/Sub"),
            ("Old/Sub", "Old/Sub", "Sub", "Sub"),
        ] {
            let text = format!(r#"{{"{section}":{{"{key}":"{value}"}}}}"#);
            let root = vault("path-setting", Some(&text));
            fs::create_dir_all(root.join(to)).unwrap();
            // A template setting names a file: its value is a file below the folder.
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
    fn a_rename_updates_the_weekly_and_monthly_template() {
        path_settings_follow("weekly", "template");
        path_settings_follow("monthly", "template");
    }

    #[test]
    fn a_rename_updates_the_weekly_and_monthly_folder() {
        path_settings_follow("weekly", "folder");
        path_settings_follow("monthly", "folder");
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
    fn a_renamed_template_file_updates_the_weekly_and_monthly_template() {
        let root = vault(
            "periodic-template-file",
            Some(r#"{"weekly":{"template":"T/Note"},"monthly":{"template":"T/Note.md"}}"#),
        );
        assert_eq!(rename_roles(&root, "T/Note.md", "T/New.md").unwrap(), 2);
        assert_eq!(setting(&root, "weekly", "template"), "T/New");
        assert_eq!(setting(&root, "monthly", "template"), "T/New.md");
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

    #[test]
    fn a_rename_updates_the_role_of_the_folder() {
        let root = vault(
            "rename",
            Some(
                r#"{"language":"de","folders":{"inbox":"In","exams":{"path":"Ex","description":"d","color":"red"}}}"#,
            ),
        );
        assert_eq!(rename_roles(&root, "In", "Eingang").unwrap(), 1);
        let json = read_json(&root);
        assert_eq!(keys(&json), ["language", "folders"]);
        assert_eq!(json["folders"]["inbox"], "Eingang");
        assert_eq!(json["folders"]["exams"]["path"], "Ex");
        // A folder with a longer name that only starts the same is not touched.
        assert_eq!(rename_roles(&root, "Ein", "X").unwrap(), 0);
    }

    #[test]
    fn a_move_of_a_parent_updates_every_role_below_it() {
        let root = vault(
            "parent",
            Some(
                r#"{"folders":{"projects":"Work","inbox":"Work/In","exams":"Workshop","archive":"Work/Old/2020"},"files":{"profile":"Work/Me.md"}}"#,
            ),
        );
        assert_eq!(rename_roles(&root, "Work", "Area/Work").unwrap(), 4);
        let json = read_json(&root);
        assert_eq!(json["folders"]["projects"], "Area/Work");
        assert_eq!(json["folders"]["inbox"], "Area/Work/In");
        assert_eq!(json["folders"]["exams"], "Workshop");
        assert_eq!(json["folders"]["archive"], "Area/Work/Old/2020");
        assert_eq!(json["files"]["profile"], "Area/Work/Me.md");
    }

    #[test]
    fn a_rename_without_roles_writes_nothing() {
        let root = vault("none", None);
        assert_eq!(rename_roles(&root, "A", "B").unwrap(), 0);
        assert!(!root.join(SOURCE).exists());
        let text = r#"{"folders":{"inbox":"In"}}"#;
        fs::write(root.join(SOURCE), text).unwrap();
        assert_eq!(rename_roles(&root, "A", "B").unwrap(), 0);
        assert_eq!(fs::read_to_string(root.join(SOURCE)).unwrap(), text);
    }
}
