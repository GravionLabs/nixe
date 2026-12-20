//! Settings page (#99): the app settings file in the app config directory, and the settings of a
//! vault that Obsidian also has (`.nixe/config.json`, else the default) that the page shows
//! read-only with their source. `.obsidian/` is not read (ADR 0007).

use std::fs;
use std::io::Write;
use std::path::Path;

use serde::Serialize;
use tauri::{AppHandle, Manager};

use crate::fileops;
use crate::vault::config::{self, Config};
use crate::vault::relink::{self, LinkFormat};

/// File name of the app settings inside the app config directory.
pub const SETTINGS_FILE: &str = "settings.json";
/// Upper bound for the settings file; the recent vaults and their layouts stay far below it.
const MAX_BYTES: usize = 1024 * 1024;

/// The settings file of `dir`; `None` when there is none yet.
pub fn read_settings(dir: &Path) -> Result<Option<String>, String> {
    match fs::read_to_string(dir.join(SETTINGS_FILE)) {
        Ok(text) => Ok(Some(text)),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(format!("{}: {e}", SETTINGS_FILE)),
    }
}

/// The language of the native menu and of the capture tray (#332).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Language {
    En,
    De,
}

/// The language the app shows: the `language` setting of the settings file (`de` or `en`), else
/// `system`, which is German when the system language starts with `de` and no letter follows
/// (the rule of `resolveLanguage` in the frontend).
pub fn resolve_language(settings: Option<&str>, system: &str) -> Language {
    let setting = settings
        .and_then(|t| serde_json::from_str::<serde_json::Value>(t).ok())
        .and_then(|v| {
            v.get("language")
                .and_then(|l| l.as_str())
                .map(str::to_string)
        });
    match setting.as_deref() {
        Some("de") => Language::De,
        Some("en") => Language::En,
        _ if is_german(system) => Language::De,
        _ => Language::En,
    }
}

fn is_german(tag: &str) -> bool {
    let tag = tag.trim();
    let starts_de = tag.get(..2).is_some_and(|p| p.eq_ignore_ascii_case("de"));
    starts_de
        && !tag[2..]
            .chars()
            .next()
            .is_some_and(|c| c.is_ascii_alphabetic())
}

/// The language of the app at startup, read from the settings file of the app config directory.
pub fn app_language(app: &AppHandle) -> Language {
    let settings = app
        .path()
        .app_config_dir()
        .ok()
        .and_then(|dir| read_settings(&dir).ok().flatten());
    let system = sys_locale::get_locale().unwrap_or_default();
    resolve_language(settings.as_deref(), &system)
}

/// Atomically replaces the settings file of `dir` (created when missing); refuses text that is no
/// JSON object, so a bug in the frontend cannot wipe the settings.
pub fn write_settings(dir: &Path, content: &str) -> Result<(), String> {
    if content.len() > MAX_BYTES {
        return Err("settings too large".into());
    }
    match serde_json::from_str::<serde_json::Value>(content) {
        Ok(v) if v.is_object() => {}
        _ => return Err("settings must be a JSON object".into()),
    }
    fs::create_dir_all(dir).map_err(|e| format!("{}: {e}", dir.display()))?;
    let target = dir.join(SETTINGS_FILE);
    let tmp = dir.join(format!(".{SETTINGS_FILE}.nixe-tmp"));
    let result = (|| {
        let mut file = fs::File::create(&tmp)?;
        file.write_all(content.as_bytes())?;
        file.sync_all()?;
        fs::rename(&tmp, &target)
    })();
    result.map_err(|e| {
        let _ = fs::remove_file(&tmp);
        format!("{}: {e}", target.display())
    })
}

/// One Obsidian setting as the page shows it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct ObsidianSetting {
    pub id: String,
    pub label: String,
    /// The value in effect; `None` when the file does not set it.
    pub value: Option<String>,
    /// The file it is read from, vault-relative: always `.nixe/config.json`.
    pub source: String,
}

fn entry(id: &str, label: &str, value: Option<String>) -> ObsidianSetting {
    ObsidianSetting {
        id: id.into(),
        label: label.into(),
        value,
        source: config::SOURCE.into(),
    }
}

/// The settings of the vault that Obsidian also has: new-note folder, attachment folder, link
/// format, templates and daily notes, from `.nixe/config.json` or else the default.
pub fn obsidian_settings(root: &Path) -> Vec<ObsidianSetting> {
    let location = fileops::new_note_location(root);
    let new_note = match location.location.as_str() {
        "folder" => format!("Folder: {}", location.folder),
        "current" => "Same folder as the current note".to_string(),
        _ => "Vault root".to_string(),
    };
    let link_format = match relink::link_format(root) {
        LinkFormat::Shortest => "Shortest path when possible",
        LinkFormat::Relative => "Relative path to the note",
        LinkFormat::Absolute => "Absolute path in the vault",
    };
    let daily = fileops::daily_notes_config(root);
    vec![
        entry(
            "new-note-location",
            "Default location for new notes",
            Some(new_note),
        ),
        entry(
            "attachment-folder",
            "Attachment folder",
            Config::load(root).attachment_folder(),
        ),
        entry(
            "link-format",
            "New link format",
            Some(link_format.to_string()),
        ),
        entry(
            "template-folder",
            "Template folder",
            fileops::template_folder(root),
        ),
        entry("daily-folder", "Daily notes folder", daily.folder),
        entry("daily-format", "Daily notes date format", daily.format),
        entry("daily-template", "Daily notes template", daily.template),
    ]
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_dir::TestDir;

    fn tmp(name: &str) -> TestDir {
        TestDir::new(&format!("nixe-settings-{name}-"))
    }

    fn value<'a>(list: &'a [ObsidianSetting], id: &str) -> &'a ObsidianSetting {
        list.iter().find(|s| s.id == id).unwrap()
    }

    #[test]
    fn a_missing_settings_file_reads_as_none() {
        let dir = tmp("missing");
        assert_eq!(read_settings(&dir).unwrap(), None);
        assert_eq!(read_settings(&dir.join("nope")).unwrap(), None);
    }

    #[test]
    fn settings_are_written_and_read_back() {
        let base = tmp("roundtrip");
        let dir = base.join("config");
        write_settings(&dir, r#"{"theme":"dark"}"#).unwrap();
        assert_eq!(
            read_settings(&dir).unwrap().as_deref(),
            Some(r#"{"theme":"dark"}"#)
        );
        write_settings(&dir, r#"{"theme":"light"}"#).unwrap();
        assert_eq!(
            read_settings(&dir).unwrap().as_deref(),
            Some(r#"{"theme":"light"}"#)
        );
        let names: Vec<_> = fs::read_dir(&dir).unwrap().flatten().collect();
        assert_eq!(names.len(), 1, "no temp file is left behind");
    }

    #[test]
    fn text_that_is_no_json_object_is_refused() {
        let dir = tmp("refuse");
        write_settings(&dir, r#"{"a":1}"#).unwrap();
        for bad in ["", "not json", "[1]", "null"] {
            assert!(write_settings(&dir, bad).is_err(), "{bad}");
        }
        assert_eq!(read_settings(&dir).unwrap().as_deref(), Some(r#"{"a":1}"#));
    }

    #[test]
    fn a_vault_without_a_config_shows_the_defaults() {
        let root = tmp("plain");
        let list = obsidian_settings(&root);
        assert_eq!(
            value(&list, "new-note-location").value.as_deref(),
            Some("Vault root")
        );
        assert_eq!(
            value(&list, "link-format").value.as_deref(),
            Some("Shortest path when possible")
        );
        assert_eq!(value(&list, "attachment-folder").value, None);
        assert_eq!(value(&list, "template-folder").value, None);
        assert_eq!(value(&list, "daily-folder").value, None);
    }

    #[test]
    fn values_and_sources_come_from_the_config() {
        let root = tmp("vault");
        fs::create_dir_all(root.join(".nixe")).unwrap();
        fs::write(
            root.join(".nixe/config.json"),
            r#"{"folders":{"templates":"Templates","inbox":"Inbox","attachments":"Files"},"daily":{"folder":"Journal","format":"YYYY-MM-DD"}}"#,
        )
        .unwrap();
        let list = obsidian_settings(&root);
        for (id, want) in [
            ("template-folder", Some("Templates")),
            ("daily-folder", Some("Journal")),
            ("daily-format", Some("YYYY-MM-DD")),
            ("daily-template", None),
            ("new-note-location", Some("Folder: Inbox")),
            ("attachment-folder", Some("Files")),
        ] {
            let setting = value(&list, id);
            assert_eq!(setting.value.as_deref(), want, "{id}");
            assert_eq!(setting.source, ".nixe/config.json", "{id}");
        }
    }

    #[test]
    fn the_obsidian_files_next_to_a_config_are_ignored() {
        let root = tmp("both");
        let obsidian = root.join(".obsidian");
        fs::create_dir_all(&obsidian).unwrap();
        fs::create_dir_all(root.join(".nixe")).unwrap();
        fs::write(
            obsidian.join("app.json"),
            r#"{"newFileLocation":"folder","newFileFolderPath":"Inbox","attachmentFolderPath":"Assets","newLinkFormat":"relative"}"#,
        )
        .unwrap();
        fs::write(obsidian.join("templates.json"), r#"{"folder":"Templates"}"#).unwrap();
        fs::write(
            obsidian.join("daily-notes.json"),
            r#"{"folder":"Daily","format":"YYYY-MM-DD","template":"Templates/Daily"}"#,
        )
        .unwrap();
        fs::write(root.join(".nixe/config.json"), r#"{"schemaVersion":2}"#).unwrap();
        let list = obsidian_settings(&root);
        assert_eq!(
            value(&list, "new-note-location").value.as_deref(),
            Some("Vault root")
        );
        assert_eq!(
            value(&list, "link-format").value.as_deref(),
            Some("Shortest path when possible")
        );
        for id in [
            "attachment-folder",
            "template-folder",
            "daily-folder",
            "daily-format",
            "daily-template",
        ] {
            assert_eq!(value(&list, id).value, None, "{id}");
        }
        assert!(list.iter().all(|s| s.source == ".nixe/config.json"));
    }

    #[test]
    fn link_format_location_and_note_relative_attachments_come_from_the_config() {
        let root = tmp("new-keys");
        fs::create_dir_all(root.join(".nixe")).unwrap();
        fs::create_dir_all(root.join(".obsidian")).unwrap();
        fs::write(
            root.join(".obsidian/app.json"),
            r#"{"newLinkFormat":"relative","newFileLocation":"folder","newFileFolderPath":"Old","attachmentFolderPath":"Old"}"#,
        )
        .unwrap();
        fs::write(
            root.join(".nixe/config.json"),
            r#"{"newNotes":{"linkFormat":"absolute","location":"current"},"attachments":{"folder":"./files"}}"#,
        )
        .unwrap();
        let list = obsidian_settings(&root);
        let format = value(&list, "link-format");
        assert_eq!(format.value.as_deref(), Some("Absolute path in the vault"));
        assert_eq!(format.source, ".nixe/config.json");
        let new_note = value(&list, "new-note-location");
        assert_eq!(
            new_note.value.as_deref(),
            Some("Same folder as the current note")
        );
        assert_eq!(new_note.source, ".nixe/config.json");
        let attachments = value(&list, "attachment-folder");
        assert_eq!(attachments.value.as_deref(), Some("./files"));
        assert_eq!(attachments.source, ".nixe/config.json");
    }

    #[test]
    fn an_invalid_nixe_config_shows_the_defaults() {
        let root = tmp("invalid-nixe");
        fs::create_dir_all(root.join(".nixe")).unwrap();
        fs::create_dir_all(root.join(".obsidian")).unwrap();
        fs::write(root.join(".nixe/config.json"), "{ nope").unwrap();
        fs::write(
            root.join(".obsidian/templates.json"),
            r#"{"folder":"Templates"}"#,
        )
        .unwrap();
        let list = obsidian_settings(&root);
        let tpl = value(&list, "template-folder");
        assert_eq!(tpl.value, None);
        assert_eq!(tpl.source, ".nixe/config.json");
    }

    #[test]
    fn the_language_setting_wins_over_the_system() {
        assert_eq!(
            resolve_language(Some(r#"{"language":"de"}"#), "en-US"),
            Language::De
        );
        assert_eq!(
            resolve_language(Some(r#"{"language":"en"}"#), "de-DE"),
            Language::En
        );
    }

    #[test]
    fn system_resolves_like_the_frontend() {
        let system = |tag: &str| resolve_language(Some(r#"{"language":"system"}"#), tag);
        assert_eq!(system("de-DE"), Language::De);
        assert_eq!(system("de_AT"), Language::De);
        assert_eq!(system(" DE "), Language::De);
        assert_eq!(system("de"), Language::De);
        assert_eq!(system("deu"), Language::En);
        assert_eq!(system("dex-x"), Language::En);
        assert_eq!(system("en-US"), Language::En);
        assert_eq!(system(""), Language::En);
    }

    #[test]
    fn a_missing_or_unknown_setting_is_system() {
        assert_eq!(resolve_language(None, "de-DE"), Language::De);
        assert_eq!(resolve_language(Some("{not json"), "de-DE"), Language::De);
        assert_eq!(
            resolve_language(Some(r#"{"language":"fr"}"#), "de-DE"),
            Language::De
        );
        assert_eq!(
            resolve_language(Some(r#"{"language":"fr"}"#), "fr-FR"),
            Language::En
        );
    }
}
