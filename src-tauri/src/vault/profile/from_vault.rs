//! The open vault saved as an own profile (#1244): its folder roles, its file roles with an empty
//! file each, the Markdown files of its template folder and the text below `## Vault-specific
//! rules` of its rules file. A profile is made to be passed on, so nothing else of the vault is
//! read, and no symlink is followed.

use std::collections::BTreeSet;
use std::fs;
use std::path::Path;

use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};

use super::copy::{base_of, check_free, check_new_id, create};
use super::{
    builtin, core_block, inside, own_file, parse, validator, AGENTS_FILE, CLAUDE_FILE, CORE_END,
    CORE_START, OWN_HEADING,
};
use crate::fileops;
use crate::vault::config::{self, Entry};
use crate::vault::resolve::is_markdown_path;

/// A folder role of the profile.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct RoleContent {
    pub role: String,
    pub path: String,
    pub description: Option<String>,
}

/// A file role of the profile: the file is created empty.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct FileContent {
    pub role: String,
    pub path: String,
}

/// What the profile of a vault holds, as the dialog lists it before the write.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Contents {
    /// The language of the vault, else English.
    pub language: String,
    pub roles: Vec<RoleContent>,
    pub files: Vec<FileContent>,
    pub template_folder: Option<String>,
    /// The templates, relative to `template_folder`.
    pub templates: Vec<String>,
    /// The text below the heading of the vault's rules.
    pub rules: Option<String>,
}

/// A vault-relative path without `.` parts; `.` is the vault root.
fn clean(path: &str) -> Result<String, String> {
    let path = inside(path)?;
    let parts: Vec<&str> = path
        .split('/')
        .filter(|p| !p.is_empty() && *p != ".")
        .collect();
    Ok(if parts.is_empty() {
        ".".to_string()
    } else {
        parts.join("/")
    })
}

/// The entries of `folders` or `files`, in the order of the configuration, with clean paths.
fn entries(json: &Map<String, Value>, name: &str) -> Result<Vec<(String, Entry)>, String> {
    let section = match json.get(name) {
        None => return Ok(Vec::new()),
        Some(value) => value
            .as_object()
            .ok_or_else(|| format!("{}: {name} is not an object", config::SOURCE))?,
    };
    section
        .iter()
        .map(|(role, value)| {
            let mut entry = Entry::from_value(value)
                .filter(|e| !e.path.trim().is_empty())
                .ok_or_else(|| format!("{}: {name}.{role} is invalid", config::SOURCE))?;
            entry.path = clean(&entry.path)?;
            Ok((role.clone(), entry))
        })
        .collect()
}

/// The language as a manifest writes it; one that is no language tag counts as English.
fn language_of(json: &Map<String, Value>) -> String {
    let raw = json.get("language").and_then(Value::as_str).unwrap_or("");
    let mut parts = raw.trim().split('-');
    let primary = parts.next().unwrap_or("").to_ascii_lowercase();
    let rest: Vec<&str> = parts.collect();
    let valid = (2..=3).contains(&primary.len())
        && primary.chars().all(|c| c.is_ascii_lowercase())
        && rest
            .iter()
            .all(|p| !p.is_empty() && p.chars().all(|c| c.is_ascii_alphanumeric()));
    if !valid {
        return "en".to_string();
    }
    std::iter::once(primary.as_str())
        .chain(rest)
        .collect::<Vec<_>>()
        .join("-")
}

/// Adds the Markdown files below `folder` to `found`, vault-relative. Hidden entries, symlinks,
/// the folders of other roles and the files of file roles are left out.
fn markdown_below(
    root: &Path,
    folder: &str,
    skip: &BTreeSet<&str>,
    found: &mut Vec<String>,
) -> Result<(), String> {
    let listing = fs::read_dir(root.join(folder)).and_then(|d| d.collect::<Result<Vec<_>, _>>());
    let listing = match listing {
        Ok(listing) => listing,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(()),
        Err(e) => return Err(format!("{folder}: {e}")),
    };
    for entry in listing {
        let name = entry.file_name();
        let name = name
            .to_str()
            .ok_or_else(|| format!("{folder}: a file name is not UTF-8"))?;
        let path = format!("{folder}/{name}");
        if name.starts_with('.') || skip.contains(path.as_str()) {
            continue;
        }
        let kind = entry.file_type().map_err(|e| format!("{path}: {e}"))?;
        if kind.is_dir() {
            markdown_below(root, &path, skip, found)?;
        } else if kind.is_file() && is_markdown_path(name) {
            found.push(path);
        }
    }
    Ok(())
}

/// The lines of `text` that are outside a fenced code block, with their index.
fn prose_lines(text: &str) -> impl Iterator<Item = (usize, &str)> {
    let mut fence: Option<&str> = None;
    text.split('\n').enumerate().filter(move |(_, line)| {
        let start = line.trim_start();
        let mark = ["```", "~~~"].into_iter().find(|m| start.starts_with(m));
        match (fence, mark) {
            (None, Some(mark)) => fence = Some(mark),
            (Some(open), Some(mark)) if open == mark => fence = None,
            (None, None) => return true,
            _ => {}
        }
        false
    })
}

/// The text below the heading of the vault's rules, without a core block; `None` when there is no
/// rules file, no heading or nothing below it.
fn rules_of(root: &Path) -> Result<Option<String>, String> {
    let there = |file: &&str| fs::symlink_metadata(root.join(file)).is_ok();
    let Some(file) = [AGENTS_FILE, CLAUDE_FILE].into_iter().find(there) else {
        return Ok(None);
    };
    let text = own_file(root, file)?.replace("\r\n", "\n");
    let Some((at, _)) = prose_lines(&text).find(|(_, l)| l.trim_end() == OWN_HEADING) else {
        return Ok(None);
    };
    let mut below = text.split('\n').skip(at + 1).collect::<Vec<_>>().join("\n");
    if let Some(start) = below.find(CORE_START) {
        if let Some(end) = below[start..].find(CORE_END) {
            below.replace_range(start..start + end + CORE_END.len(), "");
        }
    }
    let below = below.trim();
    Ok((!below.is_empty()).then(|| below.to_string()))
}

/// What the profile of the vault `root` would hold; writes nothing. Refused for a vault without
/// folder roles and for one whose layout a profile cannot say.
pub fn contents(root: &Path) -> Result<Contents, String> {
    let json = config::load_for_write(root)?;
    let folders = entries(&json, "folders")?;
    if folders.is_empty() {
        return Err(format!(
            "the vault has no folder roles: set one in {} first",
            config::SOURCE
        ));
    }
    let mut roles: Vec<RoleContent> = Vec::new();
    for (role, entry) in folders {
        if let Some(other) = roles.iter().find(|r| r.path == entry.path) {
            return Err(format!(
                "the roles {} and {role} share the folder {}; a profile has one role per folder",
                other.role, entry.path
            ));
        }
        roles.push(RoleContent {
            role,
            path: entry.path,
            description: entry.description.filter(|d| !d.is_empty()),
        });
    }

    let mut files = Vec::new();
    for (role, entry) in entries(&json, "files")? {
        if root.join(&entry.path).is_dir() {
            return Err(format!(
                "files.{role} is the folder {}, not a file",
                entry.path
            ));
        }
        files.push(FileContent {
            role,
            path: entry.path,
        });
    }

    let templates_role = roles
        .iter()
        .find(|r| r.role == "templates")
        .map(|r| r.path.clone());
    // The app's own resolution, so the templates it offers are the ones saved.
    let template_folder = fileops::template_folder(root)
        .map(|folder| clean(&folder))
        .transpose()?;
    let mut templates = Vec::new();
    if let Some(folder) = &template_folder {
        if folder == "." {
            return Err(
                "the template folder is the vault root: every note would be a template".to_string(),
            );
        }
        let skip: BTreeSet<&str> = roles
            .iter()
            .filter(|r| r.role != "templates" && r.path != *folder)
            .map(|r| r.path.as_str())
            .chain(files.iter().map(|f| f.path.as_str()))
            .collect();
        let mut found = Vec::new();
        markdown_below(root, folder, &skip, &mut found)?;
        found.sort();
        templates = found
            .iter()
            .map(|path| path[folder.len() + 1..].to_string())
            .collect();
    }
    // A profile puts its templates into the folder of the role `templates`.
    if let Some(folder) = template_folder.as_ref().filter(|_| !templates.is_empty()) {
        match &templates_role {
            Some(path) if path != folder => {
                return Err(format!(
                    "the template folder {folder} is not the folder of the role templates ({path}); a profile has one folder for both"
                ));
            }
            Some(_) => {}
            None => {
                if let Some(other) = roles.iter().find(|r| r.path == *folder) {
                    return Err(format!(
                        "the template folder {folder} has the role {}: its notes would be templates",
                        other.role
                    ));
                }
                roles.push(RoleContent {
                    role: "templates".to_string(),
                    path: folder.clone(),
                    description: None,
                });
            }
        }
    }

    Ok(Contents {
        language: language_of(&json),
        roles,
        files,
        template_folder,
        templates,
        rules: rules_of(root)?,
    })
}

/// The rules as the section of a profile, and the heading by which an existing one is found: its
/// first heading that a new rules file does not have anyway, else `## <name>` put before it.
fn section_of(rules: &str, name: &str) -> (String, String) {
    let fresh = format!("# Vault\n{}\n{OWN_HEADING}", core_block());
    let heading = prose_lines(rules)
        .map(|(_, line)| line.trim_end())
        .find(|line| {
            let level = line.len() - line.trim_start_matches('#').len();
            (1..=6).contains(&level)
                && line[level..]
                    .strip_prefix(' ')
                    .is_some_and(|t| t.starts_with(|c: char| !c.is_whitespace()))
                && !fresh.lines().any(|l| l == *line)
        });
    match heading {
        Some(heading) => (format!("{rules}\n"), heading.to_string()),
        None => (format!("## {name}\n\n{rules}\n"), format!("## {name}")),
    }
}

/// Saves the vault `root` as the own profile `id` named `name`. `expected` is what [`contents`]
/// gave before: a vault that holds something else now is refused with `changed-on-disk`, so
/// nothing is written that was not listed. A refusal writes nothing.
pub fn save(
    app_data: Option<&Path>,
    root: &Path,
    id: &str,
    name: &str,
    expected: &Contents,
) -> Result<(), String> {
    let base = base_of(app_data)?;
    check_new_id(id)?;
    check_free(&base, id)?;
    let name = name.trim();
    if name.is_empty() {
        return Err("invalid name: the profile needs a name".to_string());
    }
    let found = contents(root)?;
    if found != *expected {
        return Err("changed-on-disk".to_string());
    }

    let mut languages = vec!["en".to_string()];
    if found.language != "en" {
        languages.push(found.language.clone());
    }
    // The vault's names count as English too, which the format demands.
    let texts = |text: &str| -> Value {
        Value::Object(
            languages
                .iter()
                .map(|l| (l.clone(), Value::from(text)))
                .collect(),
        )
    };
    let mut assets: Vec<(String, String)> = Vec::new();

    let mut roles = Map::new();
    for role in &found.roles {
        let mut value = json!({ "path": texts(&role.path) });
        if let Some(description) = &role.description {
            value["description"] = texts(description);
        }
        roles.insert(role.role.clone(), value);
    }
    let mut files = Map::new();
    for file in &found.files {
        let asset = format!("files/{}.md", file.role);
        files.insert(
            file.role.clone(),
            json!({ "asset": asset, "name": texts(&file.path) }),
        );
        assets.push((asset, String::new()));
    }
    let mut templates = Vec::new();
    if let Some(folder) = &found.template_folder {
        for template in &found.templates {
            if template.contains([':', '\\']) {
                return Err(format!(
                    "{folder}/{template}: a profile cannot hold a name with “:” or “\\”"
                ));
            }
            let asset = format!("templates/{template}");
            templates.push(json!({ "asset": asset, "name": texts(template) }));
            assets.push((asset, own_file(root, &format!("{folder}/{template}"))?));
        }
    }

    let mut description = texts("A vault layout saved as a profile.");
    if description.get("de").is_some() {
        description["de"] = Value::from("Ein als Profil gespeichertes Vault-Layout.");
    }
    let mut manifest = json!({
        "schemaVersion": 1,
        "id": id,
        "version": 1,
        "name": texts(name),
        "description": description,
        "languages": languages,
        "roles": roles,
        "files": files,
        "templates": templates,
    });
    if let Some(rules) = &found.rules {
        let (section, heading) = section_of(rules, name);
        manifest["agents"] = json!({ "asset": "AGENTS.md", "headings": [heading] });
        assets.push(("AGENTS.md".to_string(), section));
    }
    let manifest = format!(
        "{}\n",
        serde_json::to_string_pretty(&manifest).map_err(|e| e.to_string())?
    );
    // What loading would refuse is refused before the write.
    let reserved: Vec<&str> = builtin()?.iter().map(|p| p.id.as_str()).collect();
    parse(id, &manifest, &validator()?, &reserved).map_err(|f| f[0].message.clone())?;

    create(&base, id, |folder| {
        let write = |path: String, text: &str| -> Result<(), String> {
            let full = folder.join(&path);
            if let Some(parent) = full.parent() {
                fs::create_dir_all(parent).map_err(|e| format!("{path}: {e}"))?;
            }
            fs::write(&full, text).map_err(|e| format!("{path}: {e}"))
        };
        write("profile.json".to_string(), &manifest)?;
        for language in &languages {
            for (asset, text) in &assets {
                write(format!("assets/{language}/{asset}"), text)?;
            }
        }
        Ok(())
    })
}

#[cfg(test)]
mod tests {
    use std::collections::BTreeMap;

    use super::*;
    use crate::test_dir::TestDir;
    use crate::vault::profile::{apply_all, list};

    fn put(root: &Path, path: &str, text: &str) {
        let full = root.join(path);
        fs::create_dir_all(full.parent().unwrap()).unwrap();
        fs::write(full, text).unwrap();
    }

    /// Every file below `root` with its text.
    fn files_of(root: &Path) -> BTreeMap<String, String> {
        fn walk(root: &Path, folder: &Path, out: &mut BTreeMap<String, String>) {
            for entry in fs::read_dir(folder).into_iter().flatten() {
                let path = entry.unwrap().path();
                if path.is_dir() {
                    walk(root, &path, out);
                } else {
                    let relative = path.strip_prefix(root).unwrap().to_string_lossy();
                    out.insert(
                        relative.replace('\\', "/"),
                        fs::read_to_string(&path).unwrap(),
                    );
                }
            }
        }
        let mut out = BTreeMap::new();
        walk(root, root, &mut out);
        out
    }

    const CONFIG: &str = r#"{
  "schemaVersion": 1,
  "language": "de",
  "folders": {
    "inbox": "Eingang",
    "templates": "Vorlagen",
    "resources": "Wissen",
    "clippings": "Wissen/Ausschnitte",
    "recipes": { "path": "Küche/Rezepte", "description": "Was gekocht wird" }
  },
  "files": { "school-profile": "Profil.md" }
}"#;

    /// A vault with roles, templates, own rules and notes everywhere.
    fn full_vault() -> TestDir {
        let vault = TestDir::new("nixe-from-vault-");
        put(&vault, ".nixe/config.json", CONFIG);
        put(&vault, "Vorlagen/Notiz.md", "# {{title}}\n");
        put(&vault, "Vorlagen/Arbeit/Protokoll.md", "## Protokoll\r\n");
        put(&vault, "Vorlagen/bild.png", "SECRET");
        put(&vault, "Vorlagen/.geheim.md", "SECRET");
        put(&vault, "Profil.md", "SECRET grade 9\n");
        put(&vault, "Tagebuch.md", "SECRET\n");
        put(&vault, "Eingang/Notiz.md", "SECRET\n");
        put(&vault, "Wissen/Ausschnitte/Artikel.md", "SECRET\n");
        put(&vault, "Küche/Rezepte/Suppe.md", "SECRET\n");
        put(
            &vault,
            "AGENTS.md",
            "# Vault\n\nSECRET above\n\n## Vault-specific rules\n\n- Datum als ISO.\n\n## Küche\n\n- Gramm statt Tassen.\n",
        );
        put(&vault, "CLAUDE.md", "@AGENTS.md\nSECRET\n");
        vault
    }

    fn saved(vault: &Path, data: &Path) -> Result<(), String> {
        let listed = contents(vault)?;
        save(Some(data), vault, "mine", "Meins", &listed)
    }

    #[test]
    fn a_vault_from_the_saved_profile_has_the_same_roles_templates_and_rules() {
        let vault = full_vault();
        let data = TestDir::new("nixe-from-vault-data-");
        saved(&vault, &data).unwrap();
        let (profiles, faults) = list(Some(&data)).unwrap();
        assert_eq!(faults, []);
        let mine = profiles.iter().find(|p| p.id == "mine").unwrap();
        assert_eq!(mine.languages, ["en", "de"]);
        assert_eq!(mine.name["en"], "Meins");

        for language in ["de", "en"] {
            let made = TestDir::new("nixe-from-vault-made-");
            apply_all(Some(&data), &["mine".into()], Some(language), &made, false).unwrap();
            let again = contents(&made).unwrap();
            let mut expected = contents(&vault).unwrap();
            expected.language = language.to_string();
            assert_eq!(again, expected);
            for template in ["Vorlagen/Notiz.md", "Vorlagen/Arbeit/Protokoll.md"] {
                assert_eq!(
                    fs::read(made.join(template)).unwrap(),
                    fs::read(vault.join(template)).unwrap()
                );
            }
            assert!(made.join("Küche/Rezepte").is_dir());
            assert_eq!(fs::read_to_string(made.join("Profil.md")).unwrap(), "");
        }
    }

    #[test]
    fn the_profile_holds_nothing_of_the_notes() {
        let vault = full_vault();
        let data = TestDir::new("nixe-from-vault-clean-");
        saved(&vault, &data).unwrap();
        let files = files_of(&data.join("profiles/mine"));
        let names: Vec<&str> = files.keys().map(String::as_str).collect();
        assert_eq!(
            names,
            [
                "assets/de/AGENTS.md",
                "assets/de/files/school-profile.md",
                "assets/de/templates/Arbeit/Protokoll.md",
                "assets/de/templates/Notiz.md",
                "assets/en/AGENTS.md",
                "assets/en/files/school-profile.md",
                "assets/en/templates/Arbeit/Protokoll.md",
                "assets/en/templates/Notiz.md",
                "profile.json",
            ]
        );
        for (path, text) in &files {
            assert!(!text.contains("SECRET"), "{path}");
        }
        assert_eq!(files["assets/de/files/school-profile.md"], "");
    }

    #[test]
    fn notes_below_another_role_or_a_file_role_are_no_templates() {
        let vault = TestDir::new("nixe-from-vault-nested-");
        put(
            &vault,
            ".nixe/config.json",
            r#"{"folders":{"templates":"T","journal":"T/Journal"},"files":{"school-profile":"T/Me.md"}}"#,
        );
        put(&vault, "T/A.md", "a");
        put(&vault, "T/Me.md", "SECRET");
        put(&vault, "T/Journal/Today.md", "SECRET");
        assert_eq!(contents(&vault).unwrap().templates, ["A.md"]);
    }

    #[cfg(unix)]
    #[test]
    fn no_symlink_is_followed() {
        use std::os::unix::fs::symlink;
        let vault = TestDir::new("nixe-from-vault-link-");
        put(
            &vault,
            ".nixe/config.json",
            r#"{"folders":{"templates":"T"}}"#,
        );
        put(&vault, "Notes/secret.md", "SECRET");
        put(&vault, "T/A.md", "a");
        symlink(vault.join("Notes"), vault.join("T/notes")).unwrap();
        symlink(vault.join("Notes/secret.md"), vault.join("T/B.md")).unwrap();
        assert_eq!(contents(&vault).unwrap().templates, ["A.md"]);

        symlink(vault.join("Notes/secret.md"), vault.join("AGENTS.md")).unwrap();
        assert!(contents(&vault).unwrap_err().contains("symlink"));
        fs::remove_file(vault.join("AGENTS.md")).unwrap();

        fs::remove_dir_all(vault.join("T")).unwrap();
        symlink(vault.join("Notes"), vault.join("T")).unwrap();
        let data = TestDir::new("nixe-from-vault-link-data-");
        assert!(saved(&vault, &data).unwrap_err().contains("symlink"));
        assert!(!data.join("profiles").exists());
    }

    #[test]
    fn a_reserved_taken_or_invalid_id_writes_nothing() {
        let vault = full_vault();
        let data = TestDir::new("nixe-from-vault-refused-");
        let listed = contents(&vault).unwrap();
        let try_id = |id: &str| save(Some(&data), &vault, id, "Mine", &listed);
        assert!(try_id("para").unwrap_err().contains("reserved"));
        assert!(try_id("../x").is_err());
        assert!(save(Some(&data), &vault, "mine", " ", &listed).is_err());
        assert!(!data.join("profiles").exists());

        fs::create_dir_all(data.join("profiles/taken")).unwrap();
        assert_eq!(try_id("taken").unwrap_err(), "already exists: taken");
        assert!(files_of(&data.join("profiles")).is_empty());
        assert!(!data.join("profiles/.taken.partial").exists());
    }

    #[test]
    fn a_vault_that_changed_since_the_list_is_not_saved() {
        let vault = full_vault();
        let data = TestDir::new("nixe-from-vault-changed-");
        let listed = contents(&vault).unwrap();
        put(&vault, "Vorlagen/Neu.md", "new");
        let refused = save(Some(&data), &vault, "mine", "Mine", &listed);
        assert_eq!(refused.unwrap_err(), "changed-on-disk");
        assert!(!data.join("profiles").exists());
    }

    #[test]
    fn a_layout_a_profile_cannot_say_is_refused_with_the_reason() {
        let vault = TestDir::new("nixe-from-vault-layout-");
        put(&vault, "A/note.md", "SECRET");
        let reason = |config: &str| {
            put(&vault, ".nixe/config.json", config);
            contents(&vault).unwrap_err()
        };
        assert!(contents(&vault).unwrap_err().contains("no folder roles"));
        assert!(reason(r#"{"folders":{}}"#).contains("no folder roles"));
        assert!(reason(r#"{"folders":{"inbox":"A","archive":"A/"}}"#).contains("share"));
        assert!(reason(r#"{"folders":{"templates":"."}}"#).contains("vault root"));
        assert!(
            reason(r#"{"folders":{"inbox":"A"},"templates":{"folder":"A"}}"#)
                .contains("has the role inbox")
        );
        assert!(
            reason(r#"{"folders":{"templates":"T"},"templates":{"folder":"A"}}"#)
                .contains("not the folder of the role templates")
        );
        assert!(reason(r#"{"folders":{"inbox":"../out"}}"#).contains("outside the vault"));

        put(&vault, ".nixe/config.json", r#"{"folders":{"own":"A"}}"#);
        let data = TestDir::new("nixe-from-vault-layout-data-");
        assert!(saved(&vault, &data)
            .unwrap_err()
            .contains("needs a description"));
        assert!(!data.join("profiles").exists());
    }

    #[test]
    fn a_template_folder_without_its_role_gets_the_role() {
        let vault = TestDir::new("nixe-from-vault-role-");
        put(
            &vault,
            ".nixe/config.json",
            r#"{"folders":{"inbox":"In"},"templates":{"folder":"T"}}"#,
        );
        put(&vault, "T/A.md", "a");
        let listed = contents(&vault).unwrap();
        assert_eq!(listed.roles[1].role, "templates");
        assert_eq!(listed.roles[1].path, "T");
    }

    #[test]
    fn the_template_folder_of_the_config_is_saved_and_obsidian_is_ignored() {
        let vault = TestDir::new("nixe-from-vault-obsidian-");
        let config = r#"{"folders":{"inbox":"In"},"templates":{"folder":"T/"}}"#;
        put(&vault, ".nixe/config.json", config);
        put(&vault, ".obsidian/templates.json", r#"{"folder":"O"}"#);
        put(&vault, "T/A.md", "a");
        put(&vault, "O/B.md", "b");
        let listed = contents(&vault).unwrap();
        assert_eq!(listed.template_folder.as_deref(), Some("T"));
        assert_eq!(listed.templates, ["A.md"]);

        let data = TestDir::new("nixe-from-vault-obsidian-data-");
        saved(&vault, &data).unwrap();
        let made = TestDir::new("nixe-from-vault-obsidian-made-");
        apply_all(Some(&data), &["mine".into()], None, &made, false).unwrap();
        assert_eq!(fs::read_to_string(made.join("T/A.md")).unwrap(), "a");
        assert_eq!(fileops::template_folder(&made).as_deref(), Some("T"));
        assert!(!made.join("O").exists());
    }

    #[test]
    fn rules_without_a_heading_get_the_name_of_the_profile() {
        let vault = TestDir::new("nixe-from-vault-rules-");
        put(&vault, ".nixe/config.json", r#"{"folders":{"inbox":"In"}}"#);
        put(
            &vault,
            "CLAUDE.md",
            "## Vault-specific rules\r\n\r\n```md\r\n## not a heading\r\n```\r\n",
        );
        let data = TestDir::new("nixe-from-vault-rules-data-");
        saved(&vault, &data).unwrap();
        let made = TestDir::new("nixe-from-vault-rules-made-");
        apply_all(Some(&data), &["mine".into()], None, &made, false).unwrap();
        assert_eq!(
            contents(&made).unwrap().rules.as_deref(),
            Some("## Meins\n\n```md\n## not a heading\n```")
        );
    }
}
