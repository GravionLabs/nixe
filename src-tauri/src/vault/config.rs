//! The vault configuration `.nixe/config.json` (ADR 0007, #439): `language`, `folders`, `files`
//! and the sections `newNotes`, `attachments`, `templates`, `daily`, `weekly` and `monthly`. It is read
//! per key; a key it does not set has its default. `.obsidian/` is only read by the import (`vault::import`, ADR 0007). The writers (#446) set and remove
//! a folder role and follow a rename; they keep the other keys and their order.
//!
//! This file reads the keys; `entry`, `path`, `faults`, `write`, `roles`, `link_colors` and
//! `follow` hold the rest.

mod entry;
mod faults;
mod follow;
mod link_colors;
mod path;
mod roles;
mod write;

pub use entry::{Entry, Layout};
pub use faults::{validate, validate_vault, Fault};
pub use follow::rename_roles;
pub use link_colors::{forget_link_colors, set_link_color};
pub(crate) use path::{note_relative, vault_path};
pub use roles::{remove_folder_role, set_folder_role, STANDARD_FOLDER_ROLES};
pub(crate) use write::{load_for_write, write_merged, SCHEMA_VERSION};
pub use write::{read_text, set_inbox_convert, write_text, ConfigText};

use std::collections::BTreeMap;
use std::fs;
use std::path::Path;

use serde_json::{Map, Value};

/// The vault-relative path of the configuration file, as the settings page shows it.
pub const SOURCE: &str = ".nixe/config.json";

/// The colors a collection of links can have (#681): the names of theme palettes. The frontend
/// holds the same list (`collection-colors.ts`).
pub const LINK_COLORS: &[&str] = &[
    "red", "orange", "amber", "green", "teal", "blue", "violet", "pink",
];

/// `.nixe/config.json` of a vault; empty when the file is missing or invalid.
#[derive(Debug, Default, Clone)]
pub struct Config {
    json: Map<String, Value>,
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

/// The sections of the command line, which mobile does not have.
#[cfg(desktop)]
impl Config {
    /// The folder of weekly notes: `weekly.folder`, else the role `journal`.
    pub fn weekly_folder(&self) -> Option<String> {
        self.section_path("weekly", "folder")
            .or_else(|| self.role_folder("journal"))
    }

    pub fn weekly_format(&self) -> Option<String> {
        self.section_text("weekly", "format")
    }

    pub fn weekly_template(&self) -> Option<String> {
        self.section_path("weekly", "template")
    }

    /// The folder of monthly notes: `monthly.folder`, else the role `journal`.
    pub fn monthly_folder(&self) -> Option<String> {
        self.section_path("monthly", "folder")
            .or_else(|| self.role_folder("journal"))
    }

    pub fn monthly_format(&self) -> Option<String> {
        self.section_text("monthly", "format")
    }

    pub fn monthly_template(&self) -> Option<String> {
        self.section_path("monthly", "template")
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
    "weekly",
    "monthly",
    "links",
    "inbox",
];

#[cfg(test)]
mod format_tests;
#[cfg(test)]
mod schema_tests;
#[cfg(test)]
mod test_support;
#[cfg(test)]
mod tests;
