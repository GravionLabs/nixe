//! The import of the `.obsidian/` settings into `.nixe/` (ADR 0007, #441). When a vault has
//! `.obsidian/` and no `.nixe/config.json`, `.nixe/config.json` is written from `app.json`,
//! `templates.json` and `daily-notes.json`, and `.obsidian/bookmarks.json` is copied to
//! `.nixe/bookmarks.json` when that does not exist. The weekly and monthly notes, and the daily
//! notes when `daily-notes.json` sets nothing, come from the settings file of the community plugin
//! Periodic Notes (#2115). It runs once: `.obsidian/` is only read and nothing is committed.
//!
//! An existing `.nixe/config.json` of `schemaVersion` 1 (or without one) is topped up once
//! (#1621): the values of `app.json` that version 1 had no key for (`newNotes.linkFormat`,
//! `newNotes.location`, `attachments.folder`) are added where the file does not decide them yet,
//! and the file becomes version 2. Every other key stays as it is, in its order; a file of version
//! 2 or newer, or one that is no JSON object, is never touched.

use std::fs;
use std::path::Path;

use serde::Serialize;
use serde_json::{json, Map, Value};

use super::config::{self, SCHEMA_VERSION, SOURCE};

mod periodic;

const BOOKMARKS: &str = ".nixe/bookmarks.json";
const PERIODIC_NOTES: &str = "plugins/periodic-notes/data.json";

/// What the import did, for the notification.
#[derive(Debug, Default, Clone, PartialEq, Eq, Serialize)]
pub struct ImportReport {
    /// The files written into `.nixe/`.
    pub written: Vec<String>,
    /// The `.obsidian/` files the values came from.
    pub sources: Vec<String>,
    /// What went wrong; the app works on with the fallback.
    pub warnings: Vec<String>,
}

/// A JSON object of `.obsidian/<name>`; `None` when it is missing, with a warning when invalid.
fn read_object(root: &Path, name: &str, report: &mut ImportReport) -> Option<Map<String, Value>> {
    let rel = format!(".obsidian/{name}");
    let text = match fs::read_to_string(root.join(&rel)) {
        Ok(text) => text,
        Err(e) => {
            if e.kind() != std::io::ErrorKind::NotFound {
                report.warnings.push(format!("{rel}: {e}"));
            }
            return None;
        }
    };
    match serde_json::from_str::<Value>(&text) {
        Ok(Value::Object(object)) => Some(object),
        Ok(_) => {
            report.warnings.push(format!("{rel} is not a JSON object"));
            None
        }
        Err(e) => {
            report.warnings.push(format!("{rel} is invalid JSON ({e})"));
            None
        }
    }
}

/// A folder or file value as a vault-relative path; `None` when it is empty, outside the vault or
/// relative to the note (`./`), which a role cannot say.
fn plain_path(object: &Map<String, Value>, key: &str) -> Option<String> {
    let raw = object.get(key)?.as_str()?.trim().replace('\\', "/");
    let path = raw.trim_matches('/');
    if path.is_empty()
        || raw.starts_with("./")
        || raw == "."
        || path.as_bytes().get(1) == Some(&b':')
        || path.split('/').any(|part| part == ".." || part == ".")
    {
        return None;
    }
    Some(path.to_string())
}

fn text(object: &Map<String, Value>, key: &str) -> Option<String> {
    let value = object.get(key)?.as_str()?.trim();
    (!value.is_empty()).then(|| value.to_string())
}

fn put(section: &mut Map<String, Value>, key: &str, value: Option<String>) {
    if let Some(value) = value {
        section.insert(key.into(), Value::String(value));
    }
}

/// The values of `app.json` that version 2 added (#1621): `newNotes.linkFormat` from
/// `newLinkFormat`, `newNotes.location` `current` from `newFileLocation`, and `attachments.folder`
/// from an `attachmentFolderPath` relative to the note (`./`, `./<sub>`).
struct AppValues {
    link_format: Option<String>,
    current: bool,
    note_relative_attachments: Option<String>,
}

fn app_values(app: &Map<String, Value>) -> AppValues {
    let link_format = text(app, "newLinkFormat")
        .filter(|v| ["shortest", "relative", "absolute"].contains(&v.as_str()));
    let current = text(app, "newFileLocation").as_deref() == Some("current");
    let note_relative_attachments = app
        .get("attachmentFolderPath")
        .and_then(Value::as_str)
        .and_then(config::note_relative)
        .and_then(Result::ok)
        .map(|tail| format!("./{tail}"));
    AppValues {
        link_format,
        current,
        note_relative_attachments,
    }
}

/// The object `key` of `json`, created when missing; `None` when it is something else.
fn object<'a>(json: &'a mut Map<String, Value>, key: &str) -> Option<&'a mut Map<String, Value>> {
    json.entry(key)
        .or_insert_with(|| Value::Object(Map::new()))
        .as_object_mut()
}

/// Whether `json` sets `section.key`.
fn has(json: &Map<String, Value>, section: &str, key: &str) -> bool {
    json.get(section)
        .and_then(Value::as_object)
        .is_some_and(|o| o.contains_key(key))
}

/// Writes `content` to `target` as a file that does not exist yet (temp file, then rename).
fn write_new(root: &Path, rel: &str, content: &str) -> std::io::Result<()> {
    let target = crate::write::create_parents_in_root(root, &root.join(rel))?;
    let tmp = crate::write::write_temp(&target, content.as_bytes())?;
    let result = (|| {
        if target.exists() {
            return Err(std::io::Error::new(
                std::io::ErrorKind::AlreadyExists,
                "exists",
            ));
        }
        fs::rename(&tmp, &target)
    })();
    if result.is_err() {
        let _ = fs::remove_file(&tmp);
    }
    result
}

/// The sections of Periodic Notes; empty without its file, with a warning when it cannot be used.
fn read_periods(root: &Path, report: &mut ImportReport) -> periodic::Periods {
    let Some(data) = read_object(root, PERIODIC_NOTES, report) else {
        return periodic::Periods::default();
    };
    periodic::periods(&data).unwrap_or_else(|| {
        report.warnings.push(format!(
            ".obsidian/{PERIODIC_NOTES} has another shape than expected"
        ));
        periodic::Periods::default()
    })
}

/// Imports the `.obsidian/` settings of the vault `root`; see the module comment.
pub fn import_obsidian(root: &Path) -> ImportReport {
    let mut report = ImportReport::default();
    if !root.join(".obsidian").is_dir() {
        return report;
    }
    if root.join(SOURCE).exists() {
        top_up(root, &mut report);
        log_report(&report);
        return report;
    }

    let app = read_object(root, "app.json", &mut report);
    let templates = read_object(root, "templates.json", &mut report);
    let daily = read_object(root, "daily-notes.json", &mut report);
    let periods = read_periods(root, &mut report);

    let mut config = Map::new();
    let mut folders = Map::new();
    let mut from = Vec::new();

    if let Some(app) = &app {
        let before = folders.len();
        if let Some(path) = plain_path(app, "attachmentFolderPath") {
            folders.insert("attachments".into(), Value::String(path));
        }
        // The folder only applies when Obsidian is set to "folder".
        if text(app, "newFileLocation").as_deref() == Some("folder") {
            if let Some(path) = plain_path(app, "newFileFolderPath") {
                folders.insert("inbox".into(), Value::String(path));
            }
        }
        let values = app_values(app);
        let mut new_notes = Map::new();
        put(&mut new_notes, "linkFormat", values.link_format);
        if values.current {
            new_notes.insert("location".into(), Value::from("current"));
        }
        if !new_notes.is_empty() {
            config.insert("newNotes".into(), Value::Object(new_notes));
        }
        if let Some(folder) = values.note_relative_attachments {
            config.insert("attachments".into(), json!({ "folder": folder }));
        }
        if folders.len() > before || !config.is_empty() {
            from.push("app.json");
        }
    }
    // Only the folder: Nixe reads no `dateFormat` or `timeFormat` of templates.
    if let Some(path) = templates
        .as_ref()
        .and_then(|templates| plain_path(templates, "folder"))
    {
        folders.insert("templates".into(), Value::String(path));
        from.push("templates.json");
    }
    if let Some(daily) = &daily {
        let mut section = Map::new();
        put(&mut section, "format", text(daily, "format"));
        put(&mut section, "template", plain_path(daily, "template"));
        if let Some(path) = plain_path(daily, "folder") {
            folders.insert("journal".into(), Value::String(path));
        }
        if !section.is_empty() || folders.contains_key("journal") {
            from.push("daily-notes.json");
        }
        if !section.is_empty() {
            config.insert("daily".into(), Value::Object(section));
        }
    }

    // The daily notes of the plugin only count when `daily-notes.json` sets nothing.
    let daily_of_periodic = periods
        .daily
        .filter(|_| !config.contains_key("daily") && !folders.contains_key("journal"));
    let mut from_periodic = false;
    for (key, section) in [
        ("daily", daily_of_periodic),
        ("weekly", periods.weekly),
        ("monthly", periods.monthly),
    ] {
        if let Some(section) = section {
            config.insert(key.into(), Value::Object(section));
            from_periodic = true;
        }
    }
    if from_periodic {
        from.push(PERIODIC_NOTES);
    }

    if !folders.is_empty() || !config.is_empty() {
        let mut out = Map::new();
        out.insert("schemaVersion".into(), json!(SCHEMA_VERSION));
        if !folders.is_empty() {
            out.insert("folders".into(), Value::Object(folders));
        }
        out.extend(config);
        let content = serde_json::to_string_pretty(&Value::Object(out)).unwrap_or_default() + "\n";
        match write_new(root, SOURCE, &content) {
            Ok(()) => {
                report.written.push(SOURCE.into());
                report
                    .sources
                    .extend(from.iter().map(|name| format!(".obsidian/{name}")));
            }
            Err(e) => report
                .warnings
                .push(format!("{SOURCE} was not written: {e}")),
        }
    }

    import_bookmarks(root, &mut report);
    log_report(&report);
    report
}

fn log_report(report: &ImportReport) {
    if !report.written.is_empty() {
        log::info!(
            "imported {} from {:?}",
            report.written.join(", "),
            report.sources
        );
    }
    for warning in &report.warnings {
        log::warn!("import of .obsidian: {warning}");
    }
}

/// Tops up a `.nixe/config.json` of version 1 from `.obsidian/app.json`; see the module comment.
/// A value the file already decides is not added: `attachments.folder` not over the role
/// `attachments`, `newNotes.location` not over `newNotes.folder` or the role `inbox`, so what is in
/// effect stays. Without a readable `app.json` the file is left as it is.
fn top_up(root: &Path, report: &mut ImportReport) {
    let Ok(mut json) = config::load_for_write(root) else {
        return;
    };
    match json.get("schemaVersion") {
        None => {}
        Some(version) if version.as_i64().is_some_and(|v| v < SCHEMA_VERSION) => {}
        Some(_) => return,
    }
    let Some(app) = read_object(root, "app.json", report) else {
        return;
    };
    let values = app_values(&app);
    let mut added = false;
    if let Some(format) = values.link_format {
        if !has(&json, "newNotes", "linkFormat") {
            if let Some(section) = object(&mut json, "newNotes") {
                section.insert("linkFormat".into(), Value::String(format));
                added = true;
            }
        }
    }
    let decided = has(&json, "newNotes", "location")
        || has(&json, "newNotes", "folder")
        || has(&json, "folders", "inbox");
    if values.current && !decided {
        if let Some(section) = object(&mut json, "newNotes") {
            section.insert("location".into(), Value::from("current"));
            added = true;
        }
    }
    if let Some(folder) = values.note_relative_attachments {
        if !has(&json, "attachments", "folder") && !has(&json, "folders", "attachments") {
            if let Some(section) = object(&mut json, "attachments") {
                section.insert("folder".into(), Value::String(folder));
                added = true;
            }
        }
    }
    json.insert("schemaVersion".into(), json!(SCHEMA_VERSION));
    match config::write_merged(root, json) {
        Ok(()) if added => {
            report.written.push(SOURCE.into());
            report.sources.push(".obsidian/app.json".into());
        }
        Ok(()) => {}
        Err(e) => report
            .warnings
            .push(format!("{SOURCE} was not topped up: {e}")),
    }
}

fn import_bookmarks(root: &Path, report: &mut ImportReport) {
    let source = ".obsidian/bookmarks.json";
    if root.join(BOOKMARKS).exists() {
        return;
    }
    let content = match fs::read_to_string(root.join(source)) {
        Ok(content) => content,
        Err(e) => {
            if e.kind() != std::io::ErrorKind::NotFound {
                report.warnings.push(format!("{source}: {e}"));
            }
            return;
        }
    };
    if let Err(e) = serde_json::from_str::<Value>(&content) {
        report
            .warnings
            .push(format!("{source} is invalid JSON ({e})"));
        return;
    }
    match write_new(root, BOOKMARKS, &content) {
        Ok(()) => {
            report.written.push(BOOKMARKS.into());
            report.sources.push(source.into());
        }
        Err(e) => report
            .warnings
            .push(format!("{BOOKMARKS} was not written: {e}")),
    }
}

#[cfg(test)]
mod tests;
