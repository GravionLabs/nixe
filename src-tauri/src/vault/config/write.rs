//! Reading `.nixe/config.json` for a write and writing it: every writer goes through [`save`], so
//! the other keys stay, in their order. The text editor of the file (#1091) and `inbox.convert`.

use std::fs;
use std::path::Path;

use serde::Serialize;
use serde_json::{Map, Value};

use super::faults::shape_faults;
use super::{validate, SOURCE};

/// The `schemaVersion` this Nixe writes; a file with a newer one is not written. Version 2 (#1621)
/// adds `newNotes.linkFormat`, `newNotes.location` and `attachments.folder`; the import tops up a
/// file of version 1 from `.obsidian/` once and sets it to 2.
pub(crate) const SCHEMA_VERSION: i64 = 2;

/// Reads the file for a write: a missing file is an empty object, an invalid or newer one an error
/// (it is never overwritten).
pub(crate) fn load_for_write(root: &Path) -> Result<Map<String, Value>, String> {
    let text = match fs::read_to_string(root.join(SOURCE)) {
        Ok(text) => text,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(Map::new()),
        Err(e) => return Err(format!("{SOURCE}: {e}")),
    };
    let json = match serde_json::from_str::<Value>(&text) {
        Ok(Value::Object(json)) => json,
        _ => return Err(format!("{SOURCE} is not a valid JSON object; not changed")),
    };
    if json
        .get("schemaVersion")
        .and_then(Value::as_i64)
        .is_some_and(|v| v > SCHEMA_VERSION)
    {
        return Err(format!("{SOURCE} has a newer schemaVersion; not changed"));
    }
    Ok(json)
}

pub(super) fn save(root: &Path, json: Map<String, Value>) -> Result<(), String> {
    fs::create_dir_all(root.join(".nixe")).map_err(|e| format!(".nixe: {e}"))?;
    let mut text = serde_json::to_string_pretty(&Value::Object(json)).map_err(|e| e.to_string())?;
    text.push('\n');
    crate::write::write_text_file(root, &root.join(SOURCE), &text)
}

/// What the editor of the configuration opens with (#1091).
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct ConfigText {
    /// The file, or without one the configuration in effect (the defaults).
    pub text: String,
    /// The file exists; the first save creates it otherwise.
    pub exists: bool,
}

/// The configuration in effect without a file, as the text of one: the defaults. `.obsidian/` is
/// not read (ADR 0007); the import writes the file from it when the vault is opened.
fn default_text() -> String {
    let json = serde_json::json!({
        "schemaVersion": SCHEMA_VERSION,
        "folders": {},
        "files": {},
        "inbox": { "convert": true },
    });
    let mut text = serde_json::to_string_pretty(&json).unwrap_or_default();
    text.push('\n');
    text
}

/// The text the editor of the configuration opens with: the file, else the configuration in effect.
pub fn read_text(root: &Path) -> Result<ConfigText, String> {
    match fs::read_to_string(root.join(SOURCE)) {
        Ok(text) => Ok(ConfigText { text, exists: true }),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(ConfigText {
            text: default_text(),
            exists: false,
        }),
        Err(e) => Err(format!("{SOURCE}: {e}")),
    }
}

/// Writes the whole file from the text of the editor (#1091), after the checks: a JSON object,
/// the shape of the roles and the rules of [`validate`]; the first fault is the error. `expected`
/// is the text of the file when the editor read it (`None`: there was none); a file that differs
/// now is refused with `changed-on-disk`, so a Git pull or an agent is never overwritten. The
/// write is that of every other writer: `schemaVersion` is set when missing, the order of the keys
/// and the keys that Nixe does not know stay as typed. A file of a newer `schemaVersion` is not
/// written.
pub fn write_text(root: &Path, text: &str, expected: Option<&str>) -> Result<(), String> {
    let on_disk = match fs::read_to_string(root.join(SOURCE)) {
        Ok(text) => Some(text),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => None,
        Err(e) => return Err(format!("{SOURCE}: {e}")),
    };
    if on_disk.as_deref() != expected {
        return Err("changed-on-disk".into());
    }
    let mut json = match serde_json::from_str::<Value>(text) {
        Ok(Value::Object(json)) => json,
        Ok(_) => return Err("The file is not a JSON object.".into()),
        Err(e) => return Err(format!("The file is no valid JSON: {e}")),
    };
    if json
        .get("schemaVersion")
        .and_then(Value::as_i64)
        .is_some_and(|v| v > SCHEMA_VERSION)
    {
        return Err(format!("{SOURCE} has a newer schemaVersion; not changed"));
    }
    let mut faults = shape_faults(&json);
    faults.extend(validate(text));
    if let Some(first) = faults.first() {
        return Err(format!("{}: {}", first.path, first.message));
    }
    ensure_schema_version(&mut json);
    save(root, json)
}

/// Writes a configuration that a caller merged into what [`load_for_write`] gave (the profile
/// engine, #1086): the same write as every other writer, with `schemaVersion` set when missing.
pub(crate) fn write_merged(root: &Path, mut json: Map<String, Value>) -> Result<(), String> {
    ensure_schema_version(&mut json);
    save(root, json)
}

pub(super) fn ensure_schema_version(json: &mut Map<String, Value>) {
    json.entry("schemaVersion")
        .or_insert(Value::from(SCHEMA_VERSION));
}

/// Writes `inbox.convert` (#949). Every other key stays, in its order; the same value again
/// writes nothing.
pub fn set_inbox_convert(root: &Path, on: bool) -> Result<(), String> {
    let mut json = load_for_write(root)?;
    if json.get("inbox").and_then(|inbox| inbox.get("convert")) == Some(&Value::Bool(on)) {
        return Ok(());
    }
    let inbox = json
        .entry("inbox")
        .or_insert_with(|| Value::Object(Map::new()))
        .as_object_mut()
        .ok_or_else(|| format!("{SOURCE}: inbox is not an object; not changed"))?;
    inbox.insert("convert".into(), Value::Bool(on));
    ensure_schema_version(&mut json);
    save(root, json)
}

#[cfg(test)]
mod tests {
    use super::super::test_support::{keys, on_disk, read_json, vault};
    use super::super::Config;
    use super::*;

    #[test]
    fn the_editor_writes_the_whole_file_and_keeps_unknown_keys_and_order() {
        let before = "{\"zeta\":1,\"folders\":{\"areas\":\"Areas\"},\"future\":{\"a\":true}}";
        let root = vault("write-text", Some(before));
        let text = "{\"zeta\":1,\"folders\":{\"areas\":\"Bereiche\"},\"future\":{\"a\":true}}";
        write_text(&root, text, Some(before)).unwrap();
        let json: Value = serde_json::from_str(&on_disk(&root)).unwrap();
        let keys: Vec<_> = json.as_object().unwrap().keys().cloned().collect();
        assert_eq!(keys, ["zeta", "folders", "future", "schemaVersion"]);
        assert_eq!(json["folders"]["areas"], "Bereiche");
        assert_eq!(json["future"]["a"], true);
    }

    #[test]
    fn the_editor_creates_the_file_and_a_file_with_faults_is_not_written() {
        let root = vault("write-new", None);
        assert!(
            write_text(&root, "{\"folders\":{\"a\":\"X\",\"b\":\"X\"}}", None)
                .unwrap_err()
                .starts_with("folders.a: ")
        );
        assert!(write_text(&root, "{\"a\":", None)
            .unwrap_err()
            .contains("no valid JSON"));
        assert!(write_text(&root, "[]", None).is_err());
        assert!(write_text(&root, "{\"folders\":{\"mine\":\"M\"}}", None)
            .unwrap_err()
            .contains("needs a description"));
        assert!(write_text(&root, "{\"folders\":{\"in/box\":\"M\"}}", None).is_err());
        assert!(write_text(&root, "{\"schemaVersion\":3}", None)
            .unwrap_err()
            .contains("newer"));
        assert!(!root.join(SOURCE).exists());
        write_text(&root, "{\"folders\":{\"inbox\":\"In\"}}", None).unwrap();
        assert!(on_disk(&root).contains("\"schemaVersion\": 2"));
    }

    #[test]
    fn a_file_that_changed_meanwhile_is_not_overwritten() {
        let root = vault("write-conflict", Some("{\"language\":\"de\"}"));
        let err = write_text(&root, "{\"language\":\"en\"}", Some("{}")).unwrap_err();
        assert_eq!(err, "changed-on-disk");
        let err = write_text(&root, "{}", None).unwrap_err();
        assert_eq!(err, "changed-on-disk");
        assert_eq!(on_disk(&root), "{\"language\":\"de\"}");
    }

    #[test]
    fn without_the_file_the_editor_starts_from_the_defaults_and_ignores_obsidian() {
        let root = vault("read-text", None);
        fs::create_dir_all(root.join(".obsidian")).unwrap();
        fs::write(
            root.join(".obsidian/templates.json"),
            "{\"folder\":\"Vorlagen\"}",
        )
        .unwrap();
        fs::write(
            root.join(".obsidian/app.json"),
            r#"{"newLinkFormat":"absolute","newFileLocation":"current","attachmentFolderPath":"./att"}"#,
        )
        .unwrap();
        let read = read_text(&root).unwrap();
        assert!(!read.exists);
        let json: Value = serde_json::from_str(&read.text).unwrap();
        assert_eq!(
            json,
            serde_json::json!({
                "schemaVersion": 2,
                "folders": {},
                "files": {},
                "inbox": { "convert": true },
            })
        );
        // What it shows is valid, so the first save works.
        write_text(&root, &read.text, None).unwrap();
        let again = read_text(&root).unwrap();
        assert!(again.exists);
    }

    #[test]
    fn setting_inbox_convert_keeps_the_other_keys_and_their_order() {
        let root = vault(
            "convert-set",
            Some(r#"{"language":"de","inbox":{"zeta":1},"folders":{"inbox":"In"}}"#),
        );
        set_inbox_convert(&root, false).unwrap();
        let json = read_json(&root);
        assert_eq!(
            keys(&json),
            ["language", "inbox", "folders", "schemaVersion"]
        );
        assert_eq!(json["inbox"], serde_json::json!({"zeta":1,"convert":false}));
        assert!(!Config::load(&root).inbox_convert());
        set_inbox_convert(&root, true).unwrap();
        assert_eq!(read_json(&root)["inbox"]["convert"], true);
    }

    #[test]
    fn setting_inbox_convert_creates_the_file_and_refuses_a_bad_section() {
        let root = vault("convert-new", None);
        set_inbox_convert(&root, false).unwrap();
        assert_eq!(
            read_json(&root),
            serde_json::json!({"inbox":{"convert":false},"schemaVersion":2})
        );
        let bad = vault("convert-bad-section", Some(r#"{"inbox":"off"}"#));
        assert!(set_inbox_convert(&bad, false).is_err());
        assert_eq!(read_json(&bad), serde_json::json!({"inbox":"off"}));
    }
}
