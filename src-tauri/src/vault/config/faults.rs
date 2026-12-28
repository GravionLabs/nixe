//! The faults of a `.nixe/config.json`: what the editor of the configuration shows (#1090) and
//! what keeps a file from being written.

use std::fs;
use std::path::Path;

use serde::Serialize;
use serde_json::{Map, Value};

use super::{note_relative, vault_path, Entry, SOURCE, STANDARD_FOLDER_ROLES};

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
        ("weekly", "folder"),
        ("weekly", "template"),
        ("monthly", "folder"),
        ("monthly", "template"),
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

/// The rules of the JSON Schema that the write does not leave to the editor: an own role is a
/// path and a description, a role name has letters, digits, `-` and `_`.
pub(super) fn shape_faults(json: &Map<String, Value>) -> Vec<Fault> {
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

pub(super) fn valid_role_name(role: &str) -> bool {
    !role.is_empty()
        && role
            .chars()
            .all(|c| c.is_alphanumeric() || c == '-' || c == '_')
}

#[cfg(test)]
mod tests {
    use super::*;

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
}
