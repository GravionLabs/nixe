//! The schema of `.nixe/config.json` (#1090) and the core describe one file: the keys, the roles
//! and the fixtures of `schemas/fixtures/vault-config/` hold both together.

use super::*;
use crate::test_dir::TestDir;

fn vault(name: &str, config: Option<&str>) -> TestDir {
    let root = TestDir::new(&format!("nixe-config-{name}-"));
    fs::create_dir_all(root.join(".nixe")).unwrap();
    if let Some(text) = config {
        fs::write(root.join(SOURCE), text).unwrap();
    }
    root
}

// The schema of the file (#1090) and the core describe one file.
const SCHEMA: &str = include_str!("../../../../schemas/vault-config.schema.json");

fn fixtures(dir: &str) -> Vec<(String, String)> {
    let base = Path::new(env!("CARGO_MANIFEST_DIR")).join("../schemas/fixtures/vault-config");
    let mut out: Vec<(String, String)> = fs::read_dir(base.join(dir))
        .unwrap()
        .map(|e| e.unwrap().path())
        .map(|p| {
            (
                p.file_name().unwrap().to_string_lossy().into_owned(),
                fs::read_to_string(&p).unwrap(),
            )
        })
        .collect();
    out.sort();
    assert!(!out.is_empty(), "no fixtures in {dir}");
    out
}

fn schema() -> Value {
    serde_json::from_str(SCHEMA).unwrap()
}

fn keys_of(value: &Value) -> Vec<String> {
    let mut keys: Vec<String> = value.as_object().unwrap().keys().cloned().collect();
    keys.sort();
    keys
}

fn sorted(list: &[&str]) -> Vec<String> {
    let mut v: Vec<String> = list.iter().map(|s| s.to_string()).collect();
    v.sort();
    v
}

/// The top-level keys the reading code names as string literals: the first argument of
/// `section(…)` / `section_path(…)` and the key of `json.get(…)`, outside the tests.
fn top_level_keys_read_by_the_core() -> std::collections::BTreeSet<String> {
    let source = include_str!("../config.rs");
    let code = source.split("#[cfg(test)]").next().unwrap();
    let mut keys = std::collections::BTreeSet::new();
    for prefix in ["section(\"", "section_path(\"", "json.get(\""] {
        for (at, _) in code.match_indices(prefix) {
            let rest = &code[at + prefix.len()..];
            keys.insert(rest[..rest.find('"').unwrap()].to_string());
        }
    }
    keys
}

#[test]
fn every_top_level_key_the_core_reads_is_known_and_in_the_schema() {
    let read = top_level_keys_read_by_the_core();
    // The scan finds the keys at all (a guard against a renamed helper).
    assert!(
        read.contains("daily") && read.contains("language"),
        "{read:?}"
    );
    let schema = schema();
    for key in &read {
        assert!(
            KNOWN_KEYS.contains(&key.as_str()),
            "{key} is read but not in KNOWN_KEYS"
        );
        assert!(
            schema["properties"].get(key).is_some(),
            "{key} is read but not in the schema"
        );
    }
}

#[test]
fn the_schema_names_the_keys_and_roles_of_the_core() {
    let schema = schema();
    assert_eq!(keys_of(&schema["properties"]), sorted(KNOWN_KEYS));
    assert_eq!(
        keys_of(&schema["properties"]["folders"]["properties"]),
        sorted(STANDARD_FOLDER_ROLES)
    );
    let skill: Vec<&str> = serde_json::from_str(include_str!(
        "../../../../skills/vault/vault-setup/assets/standard-roles.json"
    ))
    .unwrap();
    assert_eq!(sorted(&skill), sorted(STANDARD_FOLDER_ROLES));
    // Every key has a title or a description.
    for (key, value) in schema["properties"].as_object().unwrap() {
        assert!(
            value.get("title").is_some() || value.get("description").is_some(),
            "{key} has neither title nor description"
        );
    }
}

#[test]
fn the_fixtures_that_validate_are_read_without_loss() {
    let validator = jsonschema::validator_for(&schema()).unwrap();
    for (name, text) in fixtures("valid") {
        let json: Value = serde_json::from_str(&text).unwrap();
        assert!(validator.is_valid(&json), "{name} does not validate");
        assert!(validate(&text).is_empty(), "{name}: {:?}", validate(&text));
        let root = vault(&name, Some(&text));
        let config = Config::load(&root);
        let layout = config.layout();
        assert_eq!(
            layout.language.as_deref(),
            json["language"].as_str(),
            "{name}"
        );
        for (section, read) in [("folders", &layout.folders), ("files", &layout.files)] {
            let wanted = json.get(section).and_then(Value::as_object);
            assert_eq!(
                read.len(),
                wanted.map_or(0, |o| o.len()),
                "{name}: {section}"
            );
            for (role, value) in wanted.into_iter().flatten() {
                let entry = Entry::from_value(value).unwrap();
                let got = &read[role];
                assert_eq!(
                    got.path,
                    entry.path.trim_matches('/'),
                    "{name}: {section}.{role}"
                );
                assert_eq!(
                    got.description, entry.description,
                    "{name}: {section}.{role}"
                );
            }
        }
        let section = |s: &str, k: &str| json[s][k].as_str().map(str::to_string);
        assert_eq!(
            config.new_note_folder().or(None),
            section("newNotes", "folder").or_else(|| config.role_folder("inbox")),
            "{name}"
        );
        assert_eq!(
            config.template_folder(),
            section("templates", "folder").or_else(|| config.role_folder("templates")),
            "{name}"
        );
        assert_eq!(config.daily_format(), section("daily", "format"), "{name}");
        assert_eq!(
            config.daily_template(),
            section("daily", "template"),
            "{name}"
        );
        let journal = config.role_folder("journal");
        for (name_of, folder, format, template) in [
            (
                "weekly",
                config.weekly_folder(),
                config.weekly_format(),
                config.weekly_template(),
            ),
            (
                "monthly",
                config.monthly_folder(),
                config.monthly_format(),
                config.monthly_template(),
            ),
        ] {
            assert_eq!(
                folder,
                section(name_of, "folder").or_else(|| journal.clone()),
                "{name}"
            );
            assert_eq!(format, section(name_of, "format"), "{name}");
            assert_eq!(template, section(name_of, "template"), "{name}");
        }
        let archive: Vec<String> = json["links"]["archive"]
            .as_array()
            .map(|a| a.iter().map(|v| v.as_str().unwrap().to_string()).collect())
            .unwrap_or_default();
        assert_eq!(config.links_archive(), archive, "{name}");
        let colors: BTreeMap<String, String> = json["links"]["colors"]
            .as_object()
            .map(|o| {
                o.iter()
                    .map(|(k, v)| (k.clone(), v.as_str().unwrap().to_string()))
                    .collect()
            })
            .unwrap_or_default();
        assert_eq!(config.link_colors(), colors, "{name}");
        assert_eq!(
            config.inbox_convert(),
            json["inbox"]["convert"].as_bool().unwrap_or(true),
            "{name}"
        );
        assert_eq!(
            config
                .link_format()
                .map(|f| serde_json::to_value(f).unwrap()),
            json["newNotes"].get("linkFormat").cloned(),
            "{name}"
        );
        assert_eq!(
            config.new_note_location(),
            json["newNotes"]["location"].as_str(),
            "{name}"
        );
        assert_eq!(
            config.attachment_folder(),
            section("attachments", "folder").or_else(|| config.role_folder("attachments")),
            "{name}"
        );
    }
}

#[test]
fn the_fixtures_that_break_the_schema_do_not_validate() {
    let validator = jsonschema::validator_for(&schema()).unwrap();
    for (name, text) in fixtures("invalid") {
        let json: Value = serde_json::from_str(&text).unwrap();
        assert!(!validator.is_valid(&json), "{name} validates");
    }
}

#[test]
fn a_file_the_core_faults_still_validates_against_the_schema() {
    // The rules of the core are the ones a schema cannot carry.
    let validator = jsonschema::validator_for(&schema()).unwrap();
    for (name, text) in fixtures("faults") {
        let json: Value = serde_json::from_str(&text).unwrap();
        assert!(validator.is_valid(&json), "{name} does not validate");
        assert!(!validate(&text).is_empty(), "{name} has no fault");
    }
}

#[test]
fn validate_reports_two_roles_on_one_folder_at_the_second_role() {
    let text = fs::read_to_string(
        Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../schemas/fixtures/vault-config/faults/two-roles-one-folder.json"),
    )
    .unwrap();
    let faults = validate(&text);
    assert_eq!(faults.len(), 1, "{faults:?}");
    assert_eq!(faults[0].path, "folders.journal");
    assert!(faults[0].message.contains("inbox"), "{}", faults[0].message);
}

#[test]
fn validate_reports_the_other_rules_of_the_core() {
    let outside = validate(r#"{ "folders": { "inbox": "../x" }, "daily": { "folder": "C:/x" } }"#);
    let paths: Vec<&str> = outside.iter().map(|f| f.path.as_str()).collect();
    assert_eq!(paths, ["folders.inbox", "daily.folder"]);
    let shared = validate(r#"{ "folders": { "inbox": "Files", "attachments": "Files/" } }"#);
    assert_eq!(shared.len(), 1);
    assert_eq!(shared[0].path, "folders.attachments");
    assert!(shared[0].message.contains("inbox"));
    assert_eq!(validate("[]")[0].path, "$");
    assert_eq!(validate("{").len(), 1);
    assert!(validate("{}").is_empty());
}

#[test]
fn validate_reports_the_paths_of_weekly_and_monthly_outside_the_vault() {
    let (_, text) = fixtures("faults")
        .into_iter()
        .find(|(name, _)| name == "weekly-and-monthly-outside-the-vault.json")
        .unwrap();
    let faults = validate(&text);
    let paths: Vec<&str> = faults.iter().map(|f| f.path.as_str()).collect();
    assert_eq!(
        paths,
        [
            "weekly.folder",
            "weekly.template",
            "monthly.folder",
            "monthly.template"
        ]
    );
}

#[test]
fn validating_a_vault_without_a_file_has_no_faults() {
    let root = vault("no-config", None);
    assert_eq!(validate_vault(&root), Ok(Vec::new()));
    let root = vault("two", Some(r#"{ "folders": { "a": "X", "b": "X" } }"#));
    assert_eq!(validate_vault(&root).unwrap().len(), 1);
}
