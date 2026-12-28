//! The folder roles of `.nixe/config.json`: the standard names, setting and removing a role.

use std::path::Path;

use serde_json::{Map, Value};

use super::faults::valid_role_name;
use super::write::{ensure_schema_version, save};
use super::{load_for_write, vault_path, Entry, SOURCE};

/// The standard folder roles (ADR 0007); every other role name is an own role and needs a description.
pub const STANDARD_FOLDER_ROLES: &[&str] = &[
    "inbox",
    "journal",
    "templates",
    "attachments",
    "projects",
    "areas",
    "resources",
    "archive",
    "clippings",
    "subjects",
    "sources",
    "exams",
    "teaching",
    "assessments",
    "curricula",
    "classes",
    "links",
];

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

#[cfg(test)]
mod tests {
    use std::fs;

    use super::super::test_support::{keys, read_json, vault};
    use super::*;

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
}
