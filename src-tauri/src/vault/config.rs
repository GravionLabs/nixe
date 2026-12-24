//! The vault configuration `.nixe/config.json` (ADR 0007, #439): `language`, `folders`, `files`
//! and the sections `newNotes`, `attachments`, `templates` and `daily`. It is read per key; a key it does not
//! set has its default. `.obsidian/` is only read by the import (`vault::import`, ADR 0007). The writers (#446) set and remove
//! a folder role and follow a rename; they keep the other keys and their order.

mod roles;
pub use roles::STANDARD_FOLDER_ROLES;

use std::collections::BTreeMap;
use std::fs;
use std::path::{Component, Path};

use serde::Serialize;
use serde_json::{Map, Value};

/// The vault-relative path of the configuration file, as the settings page shows it.
pub const SOURCE: &str = ".nixe/config.json";

/// A `folders` or `files` entry: a path, or an object with `path` and `description`. The keys of
/// the object that Nixe does not know are kept (`extra`) so a write gives them back.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Entry {
    pub path: String,
    pub description: Option<String>,
    #[serde(skip)]
    pub extra: Map<String, Value>,
    /// Set by `layout` for the frontend: the folder or file of the entry does not exist.
    pub missing: bool,
}

impl Entry {
    pub(crate) fn from_value(value: &Value) -> Option<Entry> {
        match value {
            Value::String(path) => Some(Entry {
                path: path.clone(),
                description: None,
                extra: Map::new(),
                missing: false,
            }),
            Value::Object(object) => {
                let mut extra = object.clone();
                let path = extra.remove("path")?.as_str()?.to_string();
                let description = match extra.remove("description") {
                    Some(Value::String(d)) => Some(d),
                    Some(other) => {
                        // Not a string: kept as it was.
                        extra.insert("description".into(), other);
                        None
                    }
                    None => None,
                };
                Some(Entry {
                    path,
                    description,
                    extra,
                    missing: false,
                })
            }
            _ => None,
        }
    }

    /// The JSON form for a write: the short form when the entry is only a path.
    pub fn to_value(&self) -> Value {
        if self.description.is_none() && self.extra.is_empty() {
            return Value::String(self.path.clone());
        }
        let mut object = Map::new();
        object.insert("path".into(), Value::String(self.path.clone()));
        if let Some(d) = &self.description {
            object.insert("description".into(), Value::String(d.clone()));
        }
        for (k, v) in &self.extra {
            object.insert(k.clone(), v.clone());
        }
        Value::Object(object)
    }
}

/// What the frontend gets of the configuration.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Layout {
    pub language: Option<String>,
    pub folders: BTreeMap<String, Entry>,
    pub files: BTreeMap<String, Entry>,
    /// `inbox.convert` (#949): photos and scans written into the inbox are shrunk.
    #[serde(rename = "inboxConvert")]
    pub inbox_convert: bool,
}

impl Default for Layout {
    fn default() -> Self {
        Layout {
            language: None,
            folders: BTreeMap::new(),
            files: BTreeMap::new(),
            inbox_convert: true,
        }
    }
}

/// `.nixe/config.json` of a vault; empty when the file is missing or invalid.
#[derive(Debug, Default, Clone)]
pub struct Config {
    json: Map<String, Value>,
}

/// A folder relative to the note (`.`, `./`, `./<sub>`): `Some(Ok(sub))` with the subfolder (empty
/// for the folder of the note), `Some(Err(()))` when the subfolder leaves the vault, `None` when the
/// value is not relative to the note.
pub(crate) fn note_relative(raw: &str) -> Option<Result<String, ()>> {
    let value = raw.trim().replace('\\', "/");
    let tail = if value == "." {
        ""
    } else {
        value.strip_prefix("./")?
    };
    if tail.trim_start().starts_with('/') {
        return Some(Err(()));
    }
    Some(vault_path(tail).map(Option::unwrap_or_default))
}

/// A vault-relative path with forward slashes and without outer slashes. `None` for an empty one;
/// `Err` for one that leaves the vault (`..`, a drive or an absolute path).
pub(crate) fn vault_path(raw: &str) -> Result<Option<String>, ()> {
    let path = raw.trim().replace('\\', "/");
    let trimmed = path.trim_matches('/');
    if trimmed.is_empty() {
        return Ok(None);
    }
    // A leading `/` is the vault root, as in Obsidian; a drive or a UNC path is outside.
    let outside = path.starts_with("//")
        || path.as_bytes().get(1) == Some(&b':')
        || Path::new(trimmed)
            .components()
            .any(|c| matches!(c, Component::ParentDir | Component::Prefix(_)));
    if outside {
        return Err(());
    }
    Ok(Some(trimmed.to_string()))
}

impl Config {
    /// Reads `.nixe/config.json`. A file that is no JSON object is a warning and reads as missing.
    pub fn load(root: &Path) -> Config {
        let text = match fs::read_to_string(root.join(SOURCE)) {
            Ok(text) => text,
            Err(e) => {
                if e.kind() != std::io::ErrorKind::NotFound {
                    log::warn!("{SOURCE}: {e}; read as missing");
                }
                return Config::default();
            }
        };
        match serde_json::from_str::<Value>(&text) {
            Ok(Value::Object(json)) => Config { json },
            Ok(_) => {
                log::warn!("{SOURCE} is not a JSON object; read as missing");
                Config::default()
            }
            Err(e) => {
                log::warn!("{SOURCE} is invalid ({e}); read as missing");
                Config::default()
            }
        }
    }

    fn section(&self, name: &str, key: &str) -> Option<&Value> {
        self.json.get(name)?.as_object()?.get(key)
    }

    /// A folder or file path of the configuration; one outside the vault is a warning and unset.
    fn checked(&self, what: &str, raw: &str) -> Option<String> {
        match vault_path(raw) {
            Ok(path) => path,
            Err(()) => {
                log::warn!("{SOURCE}: {what} \"{raw}\" is outside the vault; ignored");
                None
            }
        }
    }

    fn section_path(&self, name: &str, key: &str) -> Option<String> {
        let raw = self.section(name, key)?.as_str()?;
        self.checked(&format!("{name}.{key}"), raw)
    }

    fn section_text(&self, name: &str, key: &str) -> Option<String> {
        let value = self.section(name, key)?.as_str()?.trim();
        (!value.is_empty()).then(|| value.to_string())
    }

    /// The `language` key (BCP 47); `None` when it is not set.
    pub fn language(&self) -> Option<String> {
        let value = self.json.get("language")?.as_str()?.trim();
        (!value.is_empty()).then(|| value.to_string())
    }

    fn entries(&self, name: &str) -> BTreeMap<String, Entry> {
        let Some(object) = self.json.get(name).and_then(Value::as_object) else {
            return BTreeMap::new();
        };
        let mut out = BTreeMap::new();
        for (role, value) in object {
            let Some(mut entry) = Entry::from_value(value) else {
                log::warn!("{SOURCE}: {name}.{role} is neither a path nor an object with a path");
                continue;
            };
            let Some(path) = self.checked(&format!("{name}.{role}"), &entry.path) else {
                continue;
            };
            entry.path = path;
            out.insert(role.clone(), entry);
        }
        out
    }

    /// `folders`, by role, with the paths checked.
    pub fn folders(&self) -> BTreeMap<String, Entry> {
        self.entries("folders")
    }

    /// `files`, by role, with the paths checked.
    pub fn files(&self) -> BTreeMap<String, Entry> {
        self.entries("files")
    }

    /// The path of the folder role `role`; `None` when it is not set or points outside the vault.
    pub fn role_folder(&self, role: &str) -> Option<String> {
        let entry = Entry::from_value(self.section("folders", role)?)?;
        self.checked(&format!("folders.{role}"), &entry.path)
    }

    /// The template folder: `templates.folder`, else the role `templates`.
    pub fn template_folder(&self) -> Option<String> {
        self.section_path("templates", "folder")
            .or_else(|| self.role_folder("templates"))
    }

    /// The daily notes folder: `daily.folder`, else the role `journal`.
    pub fn daily_folder(&self) -> Option<String> {
        self.section_path("daily", "folder")
            .or_else(|| self.role_folder("journal"))
    }

    pub fn daily_format(&self) -> Option<String> {
        self.section_text("daily", "format")
    }

    pub fn daily_template(&self) -> Option<String> {
        self.section_path("daily", "template")
    }

    /// The attachment folder: `attachments.folder`, else the role `attachments`. A value relative
    /// to the note is given as `./` or `./<sub>` (#1621); the caller resolves it per note.
    pub fn attachment_folder(&self) -> Option<String> {
        self.attachments_folder()
            .or_else(|| self.role_folder("attachments"))
    }

    /// `attachments.folder` (#1621): a vault path, or `./` and `./<sub>` relative to the note.
    fn attachments_folder(&self) -> Option<String> {
        let raw = self.section("attachments", "folder")?.as_str()?;
        match note_relative(raw) {
            Some(Ok(tail)) => Some(format!("./{tail}")),
            Some(Err(())) => {
                log::warn!("{SOURCE}: attachments.folder \"{raw}\" is outside the vault; ignored");
                None
            }
            None => self.checked("attachments.folder", raw),
        }
    }

    /// `newNotes.location` (#1621): `folder` or `current`; `None` when unset, an unknown value is a
    /// warning and unset.
    pub fn new_note_location(&self) -> Option<&'static str> {
        let value = self.section("newNotes", "location")?;
        match value.as_str().map(str::trim) {
            Some("folder") => Some("folder"),
            Some("current") => Some("current"),
            _ => {
                log::warn!("{SOURCE}: newNotes.location {value} is not folder or current; ignored");
                None
            }
        }
    }

    /// `newNotes.linkFormat` (#1621): the path form of new links; `None` when unset, an unknown
    /// value is a warning and unset.
    pub fn link_format(&self) -> Option<super::relink::LinkFormat> {
        use super::relink::LinkFormat;
        let value = self.section("newNotes", "linkFormat")?;
        match value.as_str().map(str::trim) {
            Some("shortest") => Some(LinkFormat::Shortest),
            Some("relative") => Some(LinkFormat::Relative),
            Some("absolute") => Some(LinkFormat::Absolute),
            _ => {
                log::warn!(
                    "{SOURCE}: newNotes.linkFormat {value} is not shortest, relative or absolute; ignored"
                );
                None
            }
        }
    }

    /// The folder of new link notes (#504): the role `links`; `None` leaves it to the caller.
    pub fn links_folder(&self) -> Option<String> {
        self.role_folder("links")
    }

    /// The archive formats of `links.archive` (#505): `html`, `screenshot`, `pdf`. Default and
    /// anything that is not a list: none (Markdown only). An unknown entry is a warning and dropped.
    pub fn links_archive(&self) -> Vec<String> {
        const KNOWN: [&str; 3] = ["html", "screenshot", "pdf"];
        let Some(value) = self.section("links", "archive") else {
            return Vec::new();
        };
        let Some(list) = value.as_array() else {
            log::warn!("{SOURCE}: links.archive is not a list; ignored");
            return Vec::new();
        };
        let mut out: Vec<String> = Vec::new();
        for item in list {
            match item.as_str().map(str::trim) {
                Some(kind) if KNOWN.contains(&kind) => {
                    if !out.iter().any(|k| k == kind) {
                        out.push(kind.to_string());
                    }
                }
                _ => log::warn!("{SOURCE}: links.archive entry {item} is not one of html, screenshot, pdf; ignored"),
            }
        }
        out
    }

    /// `inbox.convert` (#949): whether photos and scans written into the folder of the role
    /// `inbox` are converted. Default `true`; a value that is not a boolean is a warning and
    /// counts as `true`.
    pub fn inbox_convert(&self) -> bool {
        match self.section("inbox", "convert") {
            None => true,
            Some(Value::Bool(on)) => *on,
            Some(other) => {
                log::warn!("{SOURCE}: inbox.convert {other} is not true or false; read as true");
                true
            }
        }
    }

    /// The folder of new notes: `newNotes.folder`, else the role `inbox`; `None` is the vault
    /// root.
    pub fn new_note_folder(&self) -> Option<String> {
        self.section_path("newNotes", "folder")
            .or_else(|| self.role_folder("inbox"))
    }

    pub fn layout(&self) -> Layout {
        Layout {
            language: self.language(),
            folders: self.folders(),
            files: self.files(),
            inbox_convert: self.inbox_convert(),
        }
    }
}

/// The layout of the open vault for the frontend; an entry whose path does not exist is marked.
pub fn layout(root: &Path) -> Layout {
    let mut layout = Config::load(root).layout();
    for entry in layout.folders.values_mut().chain(layout.files.values_mut()) {
        entry.missing = !root.join(&entry.path).exists();
    }
    layout
}

/// The top-level keys of `.nixe/config.json` that Nixe reads or writes. `schemas/vault-config.schema.json`
/// describes the same keys; a test fails when the two differ, so a key added here needs the schema
/// (and the Zod schema of the frontend) too.
#[cfg(test)]
pub const KNOWN_KEYS: &[&str] = &[
    "schemaVersion",
    "language",
    "folders",
    "files",
    "newNotes",
    "attachments",
    "templates",
    "daily",
    "links",
    "inbox",
];

/// A fault of the file that the JSON Schema cannot carry, for an editor to show (#1090).
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Fault {
    /// The place in the file, as a JSON path: `folders.journal`.
    pub path: String,
    pub message: String,
}

fn fault(path: &str, message: String) -> Fault {
    Fault {
        path: path.to_string(),
        message,
    }
}

/// The faults of the text of a `.nixe/config.json` that a JSON Schema cannot express: a role
/// per folder, a path inside the vault, `attachments` is not the inbox. The shape (types, keys,
/// the description of an own role) is the schema's. Text that is no JSON object gives one fault
/// at the path `$`; a part of the wrong shape is skipped here, the schema reports it.
pub fn validate(text: &str) -> Vec<Fault> {
    let json = match serde_json::from_str::<Value>(text) {
        Ok(Value::Object(json)) => json,
        Ok(_) => return vec![fault("$", "The file is not a JSON object.".into())],
        Err(e) => return vec![fault("$", format!("The file is no valid JSON: {e}"))],
    };
    let mut faults = Vec::new();
    // Paths of the roles: outside the vault, and one role per folder (the second one is reported).
    let mut seen: Vec<(String, String)> = Vec::new();
    for section in ["folders", "files"] {
        let Some(Value::Object(roles)) = json.get(section) else {
            continue;
        };
        for (role, value) in roles {
            let at = format!("{section}.{role}");
            let Some(entry) = Entry::from_value(value) else {
                continue;
            };
            match vault_path(&entry.path) {
                Err(()) => faults.push(fault(
                    &at,
                    format!("The path \"{}\" is outside the vault.", entry.path),
                )),
                Ok(None) => faults.push(fault(&at, "The vault root cannot have a role.".into())),
                Ok(Some(path)) if section == "folders" => {
                    if let Some((first, _)) = seen.iter().find(|(_, p)| *p == path) {
                        let (a, b) = (first.as_str(), role.as_str());
                        let message = if [a, b].contains(&"attachments")
                            && [a, b].contains(&"inbox")
                        {
                            "The role attachments cannot share the folder of the role inbox."
                                .to_string()
                        } else {
                            format!("The folder \"{path}\" has the role {a} already; one role per folder.")
                        };
                        faults.push(fault(&at, message));
                    } else {
                        seen.push((role.clone(), path));
                    }
                }
                Ok(Some(_)) => {}
            }
        }
    }
    for (section, key) in [
        ("newNotes", "folder"),
        ("templates", "folder"),
        ("daily", "folder"),
        ("daily", "template"),
    ] {
        let Some(raw) = json
            .get(section)
            .and_then(Value::as_object)
            .and_then(|o| o.get(key))
            .and_then(Value::as_str)
        else {
            continue;
        };
        if vault_path(raw).is_err() {
            faults.push(fault(
                &format!("{section}.{key}"),
                format!("The path \"{raw}\" is outside the vault."),
            ));
        }
    }
    if let Some(raw) = json
        .get("attachments")
        .and_then(Value::as_object)
        .and_then(|o| o.get("folder"))
        .and_then(Value::as_str)
    {
        let outside = match note_relative(raw) {
            Some(tail) => tail.is_err(),
            None => vault_path(raw).is_err(),
        };
        if outside {
            faults.push(fault(
                "attachments.folder",
                format!("The path \"{raw}\" is outside the vault."),
            ));
        }
    }
    faults
}

/// [`validate`] for the file of the vault; a missing file has no faults.
pub fn validate_vault(root: &Path) -> Result<Vec<Fault>, String> {
    match fs::read_to_string(root.join(SOURCE)) {
        Ok(text) => Ok(validate(&text)),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(Vec::new()),
        Err(e) => Err(format!("{SOURCE}: {e}")),
    }
}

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

fn save(root: &Path, json: Map<String, Value>) -> Result<(), String> {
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

/// The rules of the JSON Schema that the write does not leave to the editor: an own role is a
/// path and a description, a role name has letters, digits, `-` and `_`.
fn shape_faults(json: &Map<String, Value>) -> Vec<Fault> {
    let mut faults = Vec::new();
    if let Some(version) = json.get("schemaVersion") {
        if !version.as_i64().is_some_and(|v| v >= 1) {
            faults.push(fault(
                "schemaVersion",
                "schemaVersion is a number from 1.".into(),
            ));
        }
    }
    for (section, own_needs_description) in [("folders", true), ("files", false)] {
        let Some(value) = json.get(section) else {
            continue;
        };
        let Some(roles) = value.as_object() else {
            faults.push(fault(section, format!("{section} is an object of roles.")));
            continue;
        };
        for (role, value) in roles {
            let at = format!("{section}.{role}");
            if !valid_role_name(role) {
                faults.push(fault(
                    &at,
                    "A role name has letters, digits, - and _ only.".into(),
                ));
                continue;
            }
            let Some(entry) = Entry::from_value(value) else {
                faults.push(fault(
                    &at,
                    "A role is a path or an object with a path.".into(),
                ));
                continue;
            };
            let own = own_needs_description && !STANDARD_FOLDER_ROLES.contains(&role.as_str());
            if own
                && entry
                    .description
                    .as_deref()
                    .is_none_or(|d| d.trim().is_empty())
            {
                faults.push(fault(
                    &at,
                    format!("An own role needs a description: {role}"),
                ));
            }
        }
    }
    faults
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

fn valid_role_name(role: &str) -> bool {
    !role.is_empty()
        && role
            .chars()
            .all(|c| c.is_alphanumeric() || c == '-' || c == '_')
}

/// Sets the folder role `role` on the folder `path` (vault-relative). A folder has at most one
/// role: another one is refused, or with `replace` dropped in the same write once the new one
/// is valid; the same role again changes its description. A role name is unique, a path outside the vault is refused, and
/// an own role (not a standard one) needs a description. Every other key stays, in its order.
pub fn set_folder_role(
    root: &Path,
    path: &str,
    role: &str,
    description: Option<&str>,
    replace: bool,
) -> Result<(), String> {
    let role = role.trim();
    if !valid_role_name(role) {
        return Err("A role name has letters, digits, - and _ only.".into());
    }
    let path = match vault_path(path) {
        Ok(Some(path)) => path,
        Ok(None) => return Err("The vault root cannot have a role.".into()),
        Err(()) => return Err(format!("{path} is outside the vault")),
    };
    let description = description.map(str::trim).filter(|d| !d.is_empty());
    if description.is_none() && !STANDARD_FOLDER_ROLES.contains(&role) {
        return Err(format!("An own role needs a description: {role}"));
    }
    let mut json = load_for_write(root)?;
    let mut folders = match json.get("folders") {
        Some(Value::Object(folders)) => folders.clone(),
        Some(_) => return Err(format!("{SOURCE}: folders is not an object; not changed")),
        None => Map::new(),
    };
    let mut replaced = Vec::new();
    for (name, value) in &folders {
        let Some(entry) = Entry::from_value(value) else {
            continue;
        };
        let same_path = vault_path(&entry.path).ok().flatten().as_deref() == Some(path.as_str());
        if name == role && !same_path {
            return Err(format!("The role {role} is already set on {}.", entry.path));
        }
        if same_path && name != role {
            if !replace {
                return Err(format!(
                    "{path} has the role {name} already; remove it first."
                ));
            }
            replaced.push(name.clone());
        }
    }
    for name in replaced {
        folders.shift_remove(&name);
    }
    // The same role again keeps the unknown keys of its entry.
    let mut entry = folders
        .get(role)
        .and_then(Entry::from_value)
        .unwrap_or(Entry {
            path: path.clone(),
            description: None,
            extra: Map::new(),
            missing: false,
        });
    entry.path = path;
    entry.description = description.map(str::to_string);
    folders.insert(role.into(), entry.to_value());
    json.insert("folders".into(), Value::Object(folders));
    ensure_schema_version(&mut json);
    save(root, json)
}

/// Writes a configuration that a caller merged into what [`load_for_write`] gave (the profile
/// engine, #1086): the same write as every other writer, with `schemaVersion` set when missing.
pub(crate) fn write_merged(root: &Path, mut json: Map<String, Value>) -> Result<(), String> {
    ensure_schema_version(&mut json);
    save(root, json)
}

fn ensure_schema_version(json: &mut Map<String, Value>) {
    json.entry("schemaVersion")
        .or_insert(Value::from(SCHEMA_VERSION));
}

/// Removes the role of the folder `path`; `false` when it has none. The folder stays on disk.
pub fn remove_folder_role(root: &Path, path: &str) -> Result<bool, String> {
    let path = match vault_path(path) {
        Ok(Some(path)) => path,
        Ok(None) => return Ok(false),
        Err(()) => return Err(format!("{path} is outside the vault")),
    };
    let mut json = load_for_write(root)?;
    let Some(Value::Object(folders)) = json.get_mut("folders") else {
        return Ok(false);
    };
    let found: Vec<String> = folders
        .iter()
        .filter(|(_, v)| {
            Entry::from_value(v)
                .and_then(|e| vault_path(&e.path).ok().flatten())
                .as_deref()
                == Some(path.as_str())
        })
        .map(|(k, _)| k.clone())
        .collect();
    if found.is_empty() {
        return Ok(false);
    }
    for role in found {
        folders.shift_remove(&role);
    }
    save(root, json)?;
    Ok(true)
}

/// `path` after `from` became `to`; `None` when `path` is neither `from` nor below it.
fn moved_path(path: &str, from: &str, to: &str) -> Option<String> {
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
fn follow_path_settings(json: &mut Map<String, Value>, from: &str, to: &str) -> usize {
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

/// The colors a collection of links can have (#681): the names of theme palettes. The frontend
/// holds the same list (`collection-colors.ts`).
pub const LINK_COLORS: &[&str] = &[
    "red", "orange", "amber", "green", "teal", "blue", "violet", "pink",
];

/// The links folder of the configuration in `json`: the role `links`, else `Links`.
fn links_folder_in(json: &Map<String, Value>) -> String {
    json.get("folders")
        .and_then(|folders| folders.get("links"))
        .and_then(Entry::from_value)
        .and_then(|entry| vault_path(&entry.path).ok().flatten())
        .unwrap_or_else(|| crate::links::DEFAULT_FOLDER.to_string())
}

/// `links.colors` of `json`, when both are objects.
fn colors_in(json: &mut Map<String, Value>) -> Option<&mut Map<String, Value>> {
    json.get_mut("links")?.get_mut("colors")?.as_object_mut()
}

/// Drops `links.colors`, and `links`, once they hold nothing.
fn drop_empty_colors(json: &mut Map<String, Value>) {
    let Some(Value::Object(links)) = json.get_mut("links") else {
        return;
    };
    if links
        .get("colors")
        .and_then(Value::as_object)
        .is_some_and(Map::is_empty)
    {
        links.shift_remove("colors");
        if links.is_empty() {
            json.shift_remove("links");
        }
    }
}

/// The key of a collection in `links.colors`: its folder below the links folder.
fn collection_key(collection: &str) -> Result<String, String> {
    match vault_path(collection) {
        Ok(Some(path)) => Ok(path),
        _ => Err(format!("{collection} is no collection")),
    }
}

impl Config {
    /// `links.colors`: the color of each collection, by its path below the links folder. A value
    /// that is not one of [`LINK_COLORS`] is left out, so it reads as the default color.
    pub fn link_colors(&self) -> BTreeMap<String, String> {
        let Some(colors) = self.section("links", "colors").and_then(Value::as_object) else {
            return BTreeMap::new();
        };
        colors
            .iter()
            .filter_map(|(path, color)| {
                let color = color.as_str()?;
                LINK_COLORS
                    .contains(&color)
                    .then(|| (path.clone(), color.to_string()))
            })
            .collect()
    }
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

/// Stores the color of the collection `collection` (below the links folder) in `links.colors`;
/// `None` removes it (the default color). Every other key stays, in its order.
pub fn set_link_color(root: &Path, collection: &str, color: Option<&str>) -> Result<(), String> {
    let key = collection_key(collection)?;
    if let Some(color) = color {
        if !LINK_COLORS.contains(&color) {
            return Err(format!("{color} is not a collection color"));
        }
    }
    let mut json = load_for_write(root)?;
    let Some(color) = color else {
        if colors_in(&mut json)
            .and_then(|colors| colors.shift_remove(&key))
            .is_none()
        {
            return Ok(());
        }
        drop_empty_colors(&mut json);
        return save(root, json);
    };
    let links = json
        .entry("links")
        .or_insert_with(|| Value::Object(Map::new()))
        .as_object_mut()
        .ok_or_else(|| format!("{SOURCE}: links is not an object; not changed"))?;
    let colors = links
        .entry("colors")
        .or_insert_with(|| Value::Object(Map::new()))
        .as_object_mut()
        .ok_or_else(|| format!("{SOURCE}: links.colors is not an object; not changed"))?;
    if colors.get(&key).and_then(Value::as_str) == Some(color) {
        return Ok(());
    }
    colors.insert(key, Value::from(color));
    ensure_schema_version(&mut json);
    save(root, json)
}

/// Removes the colors of the folder `path` (vault-relative) and of every folder below it, for a
/// folder that was deleted. Returns how many; the file is not read for a write when none is stored.
pub fn forget_link_colors(root: &Path, path: &str) -> Result<usize, String> {
    let Ok(Some(path)) = vault_path(path) else {
        return Ok(0);
    };
    let config = Config::load(root);
    let links = links_folder_in(&config.json);
    let below = |key: &str| moved_path(&format!("{links}/{key}"), &path, &path).is_some();
    let stored = config.section("links", "colors").and_then(Value::as_object);
    if !stored.is_some_and(|colors| colors.keys().any(|key| below(key))) {
        return Ok(0);
    }
    let mut json = load_for_write(root)?;
    let Some(colors) = colors_in(&mut json) else {
        return Ok(0);
    };
    let before = colors.len();
    colors.retain(|key, _| !below(key));
    let removed = before - colors.len();
    drop_empty_colors(&mut json);
    save(root, json)?;
    Ok(removed)
}

/// The keys of `links.colors` after the folder `from` became `to`: a key at or below `from`
/// follows into the links folder `after`, and goes when it leaves it. A folder that arrives drops
/// the colors stored for its new place. Returns how many keys changed.
fn follow_link_colors(
    json: &mut Map<String, Value>,
    (before, after): (&str, &str),
    (from, to): (&str, &str),
    folder: bool,
) -> usize {
    let Some(colors) = colors_in(json) else {
        return 0;
    };
    let mut changed = 0;
    // The new key of each entry; `None` drops it.
    let keys: Vec<Option<String>> = colors
        .keys()
        .map(|key| {
            let full = format!("{before}/{key}");
            if let Some(moved) = moved_path(&full, from, to) {
                let new = moved.strip_prefix(after).and_then(|k| k.strip_prefix('/'));
                if new != Some(key.as_str()) {
                    changed += 1;
                }
                return new.map(str::to_string);
            }
            let stale = folder && moved_path(&format!("{after}/{key}"), to, to).is_some();
            if stale {
                changed += 1;
                return None;
            }
            Some(key.clone())
        })
        .collect();
    if changed > 0 {
        let old = std::mem::take(colors);
        for ((_, value), key) in old.into_iter().zip(keys) {
            if let Some(key) = key {
                colors.insert(key, value);
            }
        }
        drop_empty_colors(json);
    }
    changed
}

/// Follows the rename or move of `from` to `to` (vault-relative): the path of every role in
/// `folders` and `files` that is `from` or below it becomes the path under `to`, so do the path
/// settings (`daily.template`, `daily.folder`, `newNotes.folder`, `templates.folder`,
/// `attachments.folder`), and the keys of `links.colors` follow their folders. Returns how many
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
mod schema_tests;
#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_dir::TestDir;

    fn on_disk(root: &Path) -> String {
        fs::read_to_string(root.join(SOURCE)).unwrap()
    }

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
    fn validate_reports_an_attachment_folder_outside_the_vault() {
        for (folder, outside) in [
            ("./", false),
            ("./sub/dir", false),
            ("Media", false),
            ("./../x", true),
            ("../x", true),
            ("C:/x", true),
        ] {
            let faults = validate(&format!(r#"{{"attachments":{{"folder":"{folder}"}}}}"#));
            assert_eq!(!faults.is_empty(), outside, "{folder}: {faults:?}");
            if outside {
                assert_eq!(faults[0].path, "attachments.folder");
            }
        }
    }

    fn vault(name: &str, config: Option<&str>) -> TestDir {
        let root = TestDir::new(&format!("nixe-config-{name}-"));
        fs::create_dir_all(root.join(".nixe")).unwrap();
        if let Some(text) = config {
            fs::write(root.join(SOURCE), text).unwrap();
        }
        root
    }

    #[test]
    fn links_archive_reads_the_known_formats() {
        let archive =
            |config: Option<&str>| Config::load(&vault("archive", config)).links_archive();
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
    fn an_unknown_key_of_an_entry_is_kept_on_write() {
        let object: Value =
            serde_json::from_str(r#"{"path":"In","description":"loose","color":"red","order":3}"#)
                .unwrap();
        let entry = Entry::from_value(&object).unwrap();
        assert_eq!(entry.extra["color"], "red");
        assert_eq!(entry.to_value(), object);
        let short = Entry::from_value(&Value::String("In".into())).unwrap();
        assert_eq!(short.to_value(), Value::String("In".into()));
    }

    fn read_json(root: &Path) -> Value {
        serde_json::from_str(&fs::read_to_string(root.join(SOURCE)).unwrap()).unwrap()
    }

    fn keys(value: &Value) -> Vec<&str> {
        value
            .as_object()
            .unwrap()
            .keys()
            .map(String::as_str)
            .collect()
    }

    #[test]
    fn setting_a_role_keeps_the_other_keys_and_their_order() {
        let root = vault(
            "set-order",
            Some(r#"{"language":"de","folders":{"inbox":"In"},"daily":{"folder":"D"},"zeta":1}"#),
        );
        set_folder_role(&root, "Prüfungen/", "exams", None, false).unwrap();
        set_folder_role(&root, "Wissen", "vault-notes", Some("loose notes"), false).unwrap();
        let json = read_json(&root);
        assert_eq!(
            keys(&json),
            ["language", "folders", "daily", "zeta", "schemaVersion"]
        );
        assert_eq!(keys(&json["folders"]), ["inbox", "exams", "vault-notes"]);
        assert_eq!(json["folders"]["exams"], "Prüfungen");
        assert_eq!(
            json["folders"]["vault-notes"],
            serde_json::json!({"path":"Wissen","description":"loose notes"})
        );
        assert_eq!(json["zeta"], 1);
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

    #[test]
    fn a_role_is_created_in_a_vault_without_a_config() {
        let root = vault("set-new", None);
        let _ = fs::remove_dir_all(root.join(".nixe"));
        set_folder_role(&root, "Inbox", "inbox", None, false).unwrap();
        assert_eq!(
            read_json(&root),
            serde_json::json!({"folders":{"inbox":"Inbox"},"schemaVersion":2})
        );
    }

    #[test]
    fn a_folder_has_one_role_and_a_name_is_unique() {
        let root = vault("unique", Some(r#"{"folders":{"inbox":"In","exams":"Ex"}}"#));
        // The name is taken by another folder.
        assert!(set_folder_role(&root, "Other", "inbox", None, false).is_err());
        // The folder has a role: a second one is refused.
        assert!(set_folder_role(&root, "In", "archive", None, false).is_err());
        assert_eq!(keys(&read_json(&root)["folders"]), ["inbox", "exams"]);
        // The same role again updates its description and keeps unknown keys.
        fs::write(
            root.join(SOURCE),
            r#"{"folders":{"mine":{"path":"M","description":"a","color":"red"}}}"#,
        )
        .unwrap();
        set_folder_role(&root, "M", "mine", Some("b"), false).unwrap();
        assert_eq!(
            read_json(&root)["folders"]["mine"],
            serde_json::json!({"path":"M","description":"b","color":"red"})
        );
    }

    #[test]
    fn a_bad_role_is_refused_and_changes_nothing() {
        let text = r#"{"folders":{"inbox":"In"}}"#;
        let root = vault("refused", Some(text));
        for (path, role, desc) in [
            ("../Other", "inbox2", Some("x")),
            ("C:/Users", "inbox2", Some("x")),
            ("", "inbox2", Some("x")),
            ("Own", "own", None),
            ("Own", "own", Some("  ")),
            ("Own", "", Some("x")),
            ("Own", "a b", Some("x")),
        ] {
            assert!(
                set_folder_role(&root, path, role, desc, false).is_err(),
                "{path} {role}"
            );
        }
        assert_eq!(fs::read_to_string(root.join(SOURCE)).unwrap(), text);
    }

    #[test]
    fn an_invalid_or_newer_file_is_not_overwritten() {
        for text in ["{ not json", "[1]", r#"{"schemaVersion":3,"folders":{}}"#] {
            let root = vault("keep", Some(text));
            assert!(
                set_folder_role(&root, "A", "inbox", None, false).is_err(),
                "{text}"
            );
            assert!(remove_folder_role(&root, "A").is_err(), "{text}");
            assert_eq!(fs::read_to_string(root.join(SOURCE)).unwrap(), text);
        }
    }

    #[test]
    fn removing_a_role_keeps_the_rest() {
        let root = vault(
            "remove",
            Some(
                r#"{"language":"de","folders":{"inbox":"In","exams":"Ex"},"files":{"profile":"P.md"}}"#,
            ),
        );
        assert!(remove_folder_role(&root, "In/").unwrap());
        assert!(!remove_folder_role(&root, "In").unwrap());
        let json = read_json(&root);
        assert_eq!(keys(&json), ["language", "folders", "files"]);
        assert_eq!(keys(&json["folders"]), ["exams"]);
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

    fn colors(root: &Path) -> Vec<(String, String)> {
        Config::load(root).link_colors().into_iter().collect()
    }

    fn pairs(list: &[(&str, &str)]) -> Vec<(String, String)> {
        list.iter()
            .map(|(k, v)| (k.to_string(), v.to_string()))
            .collect()
    }

    #[test]
    fn the_link_colors_are_read_and_an_unknown_value_is_left_out() {
        let root = vault(
            "colors-read",
            Some(
                r#"{"links":{"colors":{"Recipes":"red","Recipes/Cakes":"blue","Odd":"mauve","Num":3}}}"#,
            ),
        );
        assert_eq!(
            colors(&root),
            pairs(&[("Recipes", "red"), ("Recipes/Cakes", "blue")])
        );
        for config in [
            None,
            Some(r#"{"links":{}}"#),
            Some(r#"{"links":{"colors":[]}}"#),
            Some("{ not json"),
        ] {
            assert!(
                colors(&vault("colors-none", config)).is_empty(),
                "{config:?}"
            );
        }
    }

    #[test]
    fn setting_a_color_keeps_the_other_keys_and_their_order() {
        let root = vault(
            "colors-set",
            Some(r#"{"language":"de","links":{"archive":["html"]},"zeta":1}"#),
        );
        set_link_color(&root, "Recipes/", Some("red")).unwrap();
        set_link_color(&root, "Work", Some("blue")).unwrap();
        set_link_color(&root, "Recipes", Some("green")).unwrap();
        let json = read_json(&root);
        assert_eq!(keys(&json), ["language", "links", "zeta", "schemaVersion"]);
        assert_eq!(keys(&json["links"]), ["archive", "colors"]);
        assert_eq!(keys(&json["links"]["colors"]), ["Recipes", "Work"]);
        assert_eq!(json["links"]["colors"]["Recipes"], "green");
        // The default color removes the key; the empty map goes with the last one.
        set_link_color(&root, "Recipes", None).unwrap();
        set_link_color(&root, "Work", None).unwrap();
        assert_eq!(keys(&read_json(&root)["links"]), ["archive"]);
    }

    #[test]
    fn a_color_creates_the_file_and_the_default_color_writes_nothing() {
        let root = vault("colors-new", None);
        set_link_color(&root, "Recipes", None).unwrap();
        assert!(!root.join(SOURCE).exists());
        set_link_color(&root, "Recipes", Some("teal")).unwrap();
        assert_eq!(
            read_json(&root),
            serde_json::json!({"links":{"colors":{"Recipes":"teal"}},"schemaVersion":2})
        );
        set_link_color(&root, "Recipes", None).unwrap();
        assert_eq!(read_json(&root), serde_json::json!({"schemaVersion":2}));
    }

    #[test]
    fn a_color_is_not_written_into_a_broken_or_newer_file() {
        for text in [
            "{ not json",
            "[1]",
            r#"{"schemaVersion":3}"#,
            r#"{"links":"x"}"#,
            r#"{"links":{"colors":"x"}}"#,
        ] {
            let root = vault("colors-keep", Some(text));
            assert!(set_link_color(&root, "A", Some("red")).is_err(), "{text}");
            assert_eq!(fs::read_to_string(root.join(SOURCE)).unwrap(), text);
        }
        let root = vault("colors-bad", None);
        assert!(set_link_color(&root, "A", Some("mauve")).is_err());
        assert!(set_link_color(&root, "", Some("red")).is_err());
        assert!(set_link_color(&root, "../A", Some("red")).is_err());
        assert!(!root.join(SOURCE).exists());
    }

    /// A vault with colors, in which the folder `to` exists, as after a rename.
    fn renamed(config: &str, from: &str, to: &str) -> TestDir {
        let root = vault("colors-follow", Some(config));
        fs::create_dir_all(root.join(to)).unwrap();
        rename_roles(&root, from, to).unwrap();
        root
    }

    #[test]
    fn a_renamed_or_moved_collection_takes_its_colors_along() {
        let config = r#"{"links":{"colors":{"A":"red","A/Sub":"blue","AB":"green","Z":"teal"}}}"#;
        let root = renamed(config, "Links/A", "Links/Z/New");
        assert_eq!(
            keys(&read_json(&root)["links"]["colors"]),
            ["Z/New", "Z/New/Sub", "AB", "Z"]
        );
        assert_eq!(
            colors(&root),
            pairs(&[
                ("AB", "green"),
                ("Z", "teal"),
                ("Z/New", "red"),
                ("Z/New/Sub", "blue")
            ])
        );
    }

    #[test]
    fn a_collection_that_leaves_the_links_folder_loses_its_colors() {
        let config = r#"{"links":{"archive":[],"colors":{"A":"red","A/Sub":"blue","B":"green"}}}"#;
        let root = renamed(config, "Links/A", "Elsewhere/A");
        assert_eq!(colors(&root), pairs(&[("B", "green")]));
        // The last one takes the map with it.
        let root = renamed(r#"{"links":{"colors":{"A":"red"}}}"#, "Links/A", "A");
        assert_eq!(read_json(&root), serde_json::json!({}));
    }

    #[test]
    fn a_folder_that_arrives_does_not_take_a_color_that_was_left_there() {
        let config = r#"{"links":{"colors":{"A":"red","Old":"blue","Old/Sub":"green"}}}"#;
        let root = renamed(config, "Elsewhere", "Links/Old");
        assert_eq!(colors(&root), pairs(&[("A", "red")]));
    }

    #[test]
    fn the_colors_stay_when_the_links_folder_itself_is_renamed() {
        let root = renamed(
            r#"{"folders":{"links":"Web"},"links":{"colors":{"A":"red"}}}"#,
            "Web",
            "Bookmarks",
        );
        assert_eq!(colors(&root), pairs(&[("A", "red")]));
        // Without the role the links folder stays `Links`: the collections left it.
        let root = renamed(r#"{"links":{"colors":{"A":"red"}}}"#, "Links", "Web");
        assert!(colors(&root).is_empty());
    }

    #[test]
    fn a_rename_elsewhere_does_not_write_the_file() {
        let text = r#"{"links":{"colors":{"A":"red"}}}"#;
        let root = renamed(text, "Notes/A", "Notes/B");
        assert_eq!(fs::read_to_string(root.join(SOURCE)).unwrap(), text);
    }

    #[test]
    fn a_deleted_folder_loses_its_colors_and_those_below_it() {
        let config = r#"{"links":{"colors":{"A":"red","A/Sub":"blue","AB":"green"}}}"#;
        let root = vault("colors-forget", Some(config));
        assert_eq!(forget_link_colors(&root, "Notes/A").unwrap(), 0);
        assert_eq!(fs::read_to_string(root.join(SOURCE)).unwrap(), config);
        assert_eq!(forget_link_colors(&root, "Links/A").unwrap(), 2);
        assert_eq!(colors(&root), pairs(&[("AB", "green")]));
        // The whole links folder.
        assert_eq!(forget_link_colors(&root, "Links").unwrap(), 1);
        assert!(colors(&root).is_empty());
    }

    #[test]
    fn deleting_never_writes_a_newer_file_and_ignores_one_without_colors() {
        let text = r#"{"schemaVersion":3,"links":{"colors":{"A":"red"}}}"#;
        let root = vault("colors-newer", Some(text));
        assert!(forget_link_colors(&root, "Links/A").is_err());
        assert_eq!(forget_link_colors(&root, "Links/B").unwrap(), 0);
        assert_eq!(fs::read_to_string(root.join(SOURCE)).unwrap(), text);
    }

    #[test]
    fn replacing_a_role_is_one_write_that_a_bad_name_cannot_half_do() {
        let text = r#"{"folders":{"inbox":"In","exams":"Ex"}}"#;
        let root = vault("replace", Some(text));
        assert!(set_folder_role(&root, "In", "my role", Some("x"), true).is_err());
        assert!(set_folder_role(&root, "In", "exams", None, true).is_err());
        assert_eq!(fs::read_to_string(root.join(SOURCE)).unwrap(), text);
        set_folder_role(&root, "In", "archive", None, true).unwrap();
        let json = read_json(&root);
        assert_eq!(keys(&json["folders"]), ["exams", "archive"]);
        assert_eq!(json["folders"]["archive"], "In");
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
