use super::*;
use crate::test_dir::TestDir;
use std::path::PathBuf;

fn fixtures() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../fixtures/vault-profiles")
}

fn normalized(text: &str) -> String {
    text.replace("\r\n", "\n")
}

fn read(root: &Path, rel: &str) -> String {
    normalized(&fs::read_to_string(root.join(rel)).unwrap())
}

fn write(root: &Path, rel: &str, text: &str) {
    let path = root.join(rel);
    fs::create_dir_all(path.parent().unwrap()).unwrap();
    fs::write(path, text).unwrap();
}

/// Every folder (with a trailing `/`) and file below `root`, vault-relative and sorted.
fn tree(root: &Path) -> Vec<String> {
    fn walk(root: &Path, dir: &Path, out: &mut Vec<String>) {
        for entry in fs::read_dir(dir).unwrap() {
            let path = entry.unwrap().path();
            let rel = path
                .strip_prefix(root)
                .unwrap()
                .to_string_lossy()
                .replace('\\', "/");
            if path.is_dir() {
                out.push(format!("{rel}/"));
                walk(root, &path, out);
            } else {
                out.push(rel);
            }
        }
    }
    let mut out = Vec::new();
    walk(root, root, &mut out);
    out.sort();
    out
}

/// Every path below `root` with the content of the files, to prove that nothing changed.
fn snapshot(root: &Path) -> BTreeMap<String, Option<Vec<u8>>> {
    tree(root)
        .into_iter()
        .map(|rel| {
            let content = (!rel.ends_with('/')).then(|| fs::read(root.join(&rel)).unwrap());
            (rel, content)
        })
        .collect()
}

fn config_json(root: &Path) -> Value {
    serde_json::from_str(&read(root, config::SOURCE)).unwrap()
}

fn apply_id(id: &str, language: Option<&str>, root: &Path) -> Result<Report, String> {
    apply(&find(None, id).unwrap(), language, root)
}

/// A `folders` or `files` entry as its path: the script writes no descriptions.
fn paths_only(section: &Value) -> Value {
    Value::Object(
        section
            .as_object()
            .unwrap()
            .iter()
            .map(|(k, v)| (k.clone(), Value::String(entry_path(v).unwrap())))
            .collect(),
    )
}

/// The script's `CLAUDE.md` with its core block replaced by the engine's: the core text of the
/// script still names a `.claude` path (#1085); the rest must be equal.
fn with_engine_core(text: &str) -> String {
    let start = text.find(CORE_START).expect("core start");
    let end = text.find(CORE_END).expect("core end") + CORE_END.len();
    format!("{}{}{}", &text[..start], core_block(), &text[end..])
}

/// The golden vaults of `fixtures/vault-profiles/` were made by `Invoke-VaultSetup.ps1`
/// (`Update-GoldenVaults.ps1`). The engine makes the same folders and files with the same
/// content, except: the rules go to `AGENTS.md` (the script's `CLAUDE.md` text) with the import
/// file `CLAUDE.md`; the configuration also has `schemaVersion` (every writer of `vault::config` sets
/// it), `profiles`, and the descriptions of own roles (the vault schema requires them).
#[test]
fn every_profile_and_language_makes_the_vault_of_the_script() {
    let mut cases: Vec<PathBuf> = fs::read_dir(fixtures())
        .unwrap()
        .map(|e| e.unwrap().path())
        .filter(|p| p.is_dir())
        .collect();
    cases.sort();
    assert_eq!(cases.len(), 10, "{cases:?}");
    let vault_schema: Value =
        serde_json::from_str(include_str!("../../../../schemas/vault-config.schema.json")).unwrap();
    let vault_validator = jsonschema::validator_for(&vault_schema).unwrap();
    for case in cases {
        let name = case.file_name().unwrap().to_string_lossy().into_owned();
        let (ids, lang) = name.rsplit_once('-').unwrap();
        let ids: Vec<&str> = ids.split('-').collect();
        let golden = case.join("vault");
        let vault = TestDir::new("nixe-profile-golden-");
        for id in &ids {
            apply_id(id, Some(lang), &vault).unwrap_or_else(|e| panic!("{name}: {e}"));
        }

        // tree.txt is sorted by PowerShell (culture order); the comparison sorts both the same way.
        let mut expected: Vec<String> =
            normalized(&fs::read_to_string(case.join("tree.txt")).unwrap())
                .lines()
                .map(str::to_string)
                .collect();
        expected.sort();
        let mut actual: Vec<String> = tree(&vault)
            .into_iter()
            .filter(|p| p != CLAUDE_FILE)
            .map(|p| {
                if p == AGENTS_FILE {
                    CLAUDE_FILE.into()
                } else {
                    p
                }
            })
            .collect();
        actual.sort();
        assert_eq!(actual, expected, "{name}: the tree");

        for rel in expected.iter().filter(|p| !p.ends_with('/')) {
            let want = read(&golden, rel);
            match rel.as_str() {
                CLAUDE_FILE => assert_eq!(
                    read(&vault, AGENTS_FILE),
                    with_engine_core(&want),
                    "{name}: AGENTS.md"
                ),
                config::SOURCE => {
                    let mut got = config_json(&vault);
                    assert!(vault_validator.is_valid(&got), "{name}: the vault schema");
                    assert!(config::validate(&read(&vault, rel)).is_empty(), "{name}");
                    let object = got.as_object_mut().unwrap();
                    assert_eq!(object.remove("schemaVersion"), Some(Value::from(2)));
                    let recorded = object.remove("profiles").unwrap();
                    let applied: Map<String, Value> = ids
                        .iter()
                        .map(|id| (id.to_string(), Value::from(1)))
                        .collect();
                    assert_eq!(recorded, Value::Object(applied), "{name}: profiles");
                    for key in ["folders", "files"] {
                        if let Some(section) = object.get(key).cloned() {
                            object.insert(key.into(), paths_only(&section));
                        }
                    }
                    let want: Value = serde_json::from_str(&want).unwrap();
                    assert_eq!(got, want, "{name}: .nixe/config.json");
                }
                _ => assert_eq!(read(&vault, rel), want, "{name}: {rel}"),
            }
        }
        assert_eq!(read(&vault, CLAUDE_FILE), "@AGENTS.md\n", "{name}");
    }
}

#[test]
fn the_built_in_profiles_load_and_are_listed() {
    let (list, faults) = list(None).unwrap();
    assert!(faults.is_empty());
    let ids: Vec<&str> = list.iter().map(|p| p.id.as_str()).collect();
    assert_eq!(ids, ["para", "school", "teacher"]);
    for info in &list {
        assert_eq!(info.languages, ["en", "de"], "{}", info.id);
        assert!(info.name.contains_key("de") && info.name.contains_key("en"));
        assert!(
            info.skills.contains(&"vault-setup".to_string()),
            "{}",
            info.id
        );
    }
    assert_eq!(find(None, "school").unwrap().info().name["de"], "Schule");
    assert!(find(None, "nope").unwrap_err().contains("unknown profile"));
}

#[test]
fn a_manifest_that_breaks_the_schema_is_refused() {
    let schema: Value = serde_json::from_str(SCHEMA).unwrap();
    let validator = jsonschema::validator_for(&schema).unwrap();
    let dir =
        Path::new(env!("CARGO_MANIFEST_DIR")).join("../schemas/fixtures/vault-profile/invalid");
    let mut count = 0;
    for entry in fs::read_dir(dir).unwrap() {
        let path = entry.unwrap().path();
        let text = fs::read_to_string(&path).unwrap();
        let id = serde_json::from_str::<Value>(&text).unwrap()["id"]
            .as_str()
            .unwrap_or("x")
            .to_string();
        assert!(load(&id, &text, &validator).is_err(), "{}", path.display());
        count += 1;
    }
    assert!(count >= 6);
    // A valid manifest in the wrong folder, and one whose asset is missing.
    let para = embedded("para/profile.json").unwrap();
    assert!(load("other", para, &validator).unwrap_err().contains("id"));
    let missing = para.replace("templates/Note.md", "templates/Gone.md");
    assert!(load("para", &missing, &validator)
        .unwrap_err()
        .contains("Gone.md"));
}

#[test]
fn a_second_apply_keeps_every_path_and_changes_nothing() {
    for ids in [
        vec!["para"],
        vec!["school"],
        vec!["teacher"],
        vec!["para", "school"],
    ] {
        for lang in ["en", "de"] {
            let vault = TestDir::new("nixe-profile-again-");
            for id in &ids {
                apply_id(id, Some(lang), &vault).unwrap();
            }
            let before = snapshot(&vault);
            for id in &ids {
                let report = apply_id(id, None, &vault).unwrap();
                for change in &report.paths {
                    assert_eq!(change.status, Status::Kept, "{ids:?} {lang}: {change:?}");
                }
                assert!(report.paths.len() > 5);
            }
            assert_eq!(snapshot(&vault), before, "{ids:?} {lang}");
        }
    }
}

#[test]
fn the_first_apply_reports_what_it_created() {
    let vault = TestDir::new("nixe-profile-report-");
    let report = apply_id("para", None, &vault).unwrap();
    assert_eq!(report.language, "en");
    assert_eq!(report.status("Inbox/"), Some(Status::Created));
    assert_eq!(report.status("Resources/Clippings/"), Some(Status::Created));
    assert_eq!(report.status("Templates/Note.md"), Some(Status::Created));
    assert_eq!(report.status(AGENTS_FILE), Some(Status::Created));
    assert_eq!(report.status(CLAUDE_FILE), Some(Status::Created));
    assert_eq!(report.status(config::SOURCE), Some(Status::Created));
    assert!(report.notices.is_empty(), "{:?}", report.notices);
    let json = config_json(&vault);
    let keys: Vec<&str> = json
        .as_object()
        .unwrap()
        .keys()
        .map(String::as_str)
        .collect();
    assert_eq!(
        keys,
        [
            "schemaVersion",
            "language",
            "folders",
            "templates",
            "profiles"
        ]
    );
    // The next profile adds to the configuration.
    let report = apply_id("school", None, &vault).unwrap();
    assert_eq!(report.status(config::SOURCE), Some(Status::Updated));
    assert_eq!(report.status(AGENTS_FILE), Some(Status::Updated));
    assert_eq!(report.status("Areas/School/"), Some(Status::Created));
    assert_eq!(report.status("Templates/"), Some(Status::Kept));
    assert!(report
        .notices
        .iter()
        .any(|n| n.contains("kept folders.inbox")));
}

#[test]
fn another_language_than_the_vaults_is_refused_and_nothing_is_written() {
    let vault = TestDir::new("nixe-profile-lang-");
    apply_id("para", Some("en"), &vault).unwrap();
    let before = snapshot(&vault);
    let error = apply_id("school", Some("de"), &vault).unwrap_err();
    assert!(error.contains("language is en, not de"), "{error}");
    assert_eq!(snapshot(&vault), before);
    // Without a language the vault's counts.
    let report = apply_id("school", None, &vault).unwrap();
    assert_eq!(report.language, "en");

    let fresh = TestDir::new("nixe-profile-lang-");
    write(&fresh, config::SOURCE, "{\"language\": \"de\"}\n");
    let before = snapshot(&fresh);
    assert!(apply_id("para", Some("en"), &fresh).is_err());
    assert_eq!(snapshot(&fresh), before);
}

#[test]
fn a_language_without_names_falls_back_to_english() {
    let vault = TestDir::new("nixe-profile-fr-");
    let report = apply_id("para", Some("fr"), &vault).unwrap();
    assert_eq!(report.language, "fr");
    assert!(report.notices.iter().any(|n| n.contains("language fr")));
    assert!(vault.join("Inbox").is_dir());
    assert_eq!(config_json(&vault)["language"], "fr");
}

#[test]
fn a_file_that_exists_with_other_content_is_kept_and_reported() {
    let vault = TestDir::new("nixe-profile-kept-");
    write(&vault, "Templates/Note.md", "my own note template\n");
    write(&vault, "Profile.md", "me\n");
    let report = apply_id("para", None, &vault).unwrap();
    assert_eq!(report.status("Templates/Note.md"), Some(Status::Kept));
    assert_eq!(report.status("Templates/Meeting.md"), Some(Status::Created));
    assert!(report
        .notices
        .iter()
        .any(|n| n == "Templates/Note.md exists with other content; kept"));
    assert_eq!(read(&vault, "Templates/Note.md"), "my own note template\n");
    let report = apply_id("school", None, &vault).unwrap();
    assert_eq!(report.status("Profile.md"), Some(Status::Kept));
    assert_eq!(read(&vault, "Profile.md"), "me\n");
}

#[test]
fn an_existing_entry_of_the_configuration_is_kept() {
    let vault = TestDir::new("nixe-profile-entry-");
    let text = "{\n  \"folders\": {\"inbox\": \"In\", \"own\": {\"path\": \"Own\", \"description\": \"Mine\", \"x\": 1}},\n  \"extra\": true\n}\n";
    write(&vault, config::SOURCE, text);
    let report = apply_id("para", None, &vault).unwrap();
    assert_eq!(report.status("In/"), Some(Status::Created));
    assert_eq!(report.status(config::SOURCE), Some(Status::Updated));
    let json = config_json(&vault);
    assert_eq!(json["folders"]["inbox"], "In");
    assert_eq!(json["folders"]["own"]["x"], 1);
    assert_eq!(json["extra"], true);
    assert_eq!(json["profiles"]["para"], 1);
    let keys: Vec<&str> = json
        .as_object()
        .unwrap()
        .keys()
        .map(String::as_str)
        .collect();
    assert_eq!(
        keys,
        [
            "folders",
            "extra",
            "language",
            "templates",
            "profiles",
            "schemaVersion"
        ]
    );
}

#[test]
fn a_role_on_the_folder_of_another_role_is_refused_before_any_write() {
    let vault = TestDir::new("nixe-profile-clash-");
    write(
        &vault,
        config::SOURCE,
        "{\"folders\": {\"inbox\": \"Attachments\"}}\n",
    );
    let before = snapshot(&vault);
    let error = apply_id("para", None, &vault).unwrap_err();
    assert!(error.contains("attachments cannot share"), "{error}");
    assert_eq!(snapshot(&vault), before);

    let vault = TestDir::new("nixe-profile-clash-");
    write(
        &vault,
        config::SOURCE,
        "{\"folders\": {\"projects\": \"Journal\"}}\n",
    );
    let error = apply_id("para", None, &vault).unwrap_err();
    assert!(error.contains("has the role projects already"), "{error}");
    assert!(!vault.join("Inbox").exists());
}

#[test]
fn a_config_that_cannot_be_merged_stays_as_it_was() {
    for text in ["not json", "{\"schemaVersion\": 99}", "{\"folders\": []}"] {
        let vault = TestDir::new("nixe-profile-bad-");
        write(&vault, config::SOURCE, text);
        let before = snapshot(&vault);
        assert!(apply_id("para", None, &vault).is_err(), "{text}");
        assert_eq!(snapshot(&vault), before, "{text}");
    }
    // A file where a folder of a role belongs.
    let vault = TestDir::new("nixe-profile-bad-");
    write(&vault, "Inbox", "a file");
    let before = snapshot(&vault);
    assert!(apply_id("para", None, &vault)
        .unwrap_err()
        .contains("Inbox is a file"));
    assert_eq!(snapshot(&vault), before);
}

#[test]
fn an_older_school_vault_keeps_its_files_profile() {
    let vault = TestDir::new("nixe-profile-old-");
    write(
        &vault,
        config::SOURCE,
        "{\"files\": {\"profile\": \"Me.md\"}}\n",
    );
    let report = apply_id("school", None, &vault).unwrap();
    assert_eq!(report.status("Me.md"), Some(Status::Created));
    let json = config_json(&vault);
    assert!(json["files"].get("school-profile").is_none());
    assert!(!vault.join("Profile.md").exists());
}

#[test]
fn a_newer_recorded_version_of_a_profile_stays() {
    let vault = TestDir::new("nixe-profile-version-");
    write(
        &vault,
        config::SOURCE,
        "{\"profiles\": {\"para\": 7, \"own\": 2}}\n",
    );
    apply_id("para", None, &vault).unwrap();
    let json = config_json(&vault);
    assert_eq!(json["profiles"], serde_json::json!({ "para": 7, "own": 2 }));
}

#[test]
fn a_new_vault_gets_agents_md_and_the_import() {
    let vault = TestDir::new("nixe-profile-rules-");
    apply_id("para", None, &vault).unwrap();
    let text = read(&vault, AGENTS_FILE);
    assert!(text.starts_with(&format!(
        "# Vault\n\n{}\n\n## Vault-specific rules\n\n## PARA vault\n",
        core_block()
    )));
    assert_eq!(read(&vault, CLAUDE_FILE), "@AGENTS.md\n");
    // The second profile adds its section once.
    apply_id("school", None, &vault).unwrap();
    apply_id("school", None, &vault).unwrap();
    let text = read(&vault, AGENTS_FILE);
    assert_eq!(text.matches("## School area").count(), 1);
    assert_eq!(text.matches(CORE_START).count(), 1);
}

#[test]
fn a_vault_with_agents_md_is_written_there_and_its_claude_md_left_alone() {
    let vault = TestDir::new("nixe-profile-rules-");
    write(&vault, AGENTS_FILE, "# My rules\n\nBe brief.\n");
    write(&vault, CLAUDE_FILE, "# Claude\n\nOwn text.\n");
    let report = apply_id("para", None, &vault).unwrap();
    assert_eq!(report.status(AGENTS_FILE), Some(Status::Updated));
    assert_eq!(report.status(CLAUDE_FILE), Some(Status::Kept));
    assert!(report
        .notices
        .iter()
        .any(|n| n.contains("does not import AGENTS.md")));
    assert_eq!(read(&vault, CLAUDE_FILE), "# Claude\n\nOwn text.\n");
    let text = read(&vault, AGENTS_FILE);
    let expected = format!(
        "# My rules\n\n{}\n\n\nBe brief.\n\n## Vault-specific rules\n\n{}\n",
        core_block(),
        find(None, "para")
            .unwrap()
            .asset("en", "AGENTS.md")
            .unwrap()
            .trim()
    );
    assert_eq!(text, expected);

    // With the import there is no notice; without a CLAUDE.md none is created.
    let vault = TestDir::new("nixe-profile-rules-");
    write(&vault, AGENTS_FILE, "# My rules\n");
    write(&vault, CLAUDE_FILE, "@AGENTS.md\n\nMore.\n");
    let report = apply_id("para", None, &vault).unwrap();
    assert!(
        !report.notices.iter().any(|n| n.contains("import")),
        "{:?}",
        report.notices
    );
    let vault = TestDir::new("nixe-profile-rules-");
    write(&vault, AGENTS_FILE, "# My rules\n");
    let report = apply_id("para", None, &vault).unwrap();
    assert_eq!(report.status(CLAUDE_FILE), None);
    assert!(!vault.join(CLAUDE_FILE).exists());
}

#[test]
fn a_vault_with_only_claude_md_is_written_there_and_nothing_is_moved() {
    let vault = TestDir::new("nixe-profile-rules-");
    let own = format!(
        "# Vault\n\n{CORE_START}\nold core\n{CORE_END}\n\n## Vault-specific rules\n\nMine.\n"
    );
    write(&vault, CLAUDE_FILE, &own.replace('\n', "\r\n"));
    let report = apply_id("para", None, &vault).unwrap();
    assert_eq!(report.status(CLAUDE_FILE), Some(Status::Updated));
    assert_eq!(report.status(AGENTS_FILE), None);
    assert!(!vault.join(AGENTS_FILE).exists());
    assert!(report
        .notices
        .iter()
        .any(|n| n.contains("written to CLAUDE.md")));
    let raw = fs::read_to_string(vault.join(CLAUDE_FILE)).unwrap();
    // The existing block and the user's text stay; the line endings of the file too.
    assert!(raw.starts_with(&own.replace('\n', "\r\n")), "{raw}");
    assert!(!raw.replace("\r\n", "").contains('\n'));
    assert!(normalized(&raw).contains("\n## PARA vault\n"));
    let again = apply_id("para", None, &vault).unwrap();
    assert_eq!(again.status(CLAUDE_FILE), Some(Status::Kept));
}

#[test]
fn every_embedded_file_is_a_file_of_the_profiles_folder() {
    let base = Path::new(env!("CARGO_MANIFEST_DIR")).join("profiles");
    let on_disk: Vec<String> = tree(&base)
        .into_iter()
        .filter(|p| !p.ends_with('/'))
        .collect();
    let embedded: Vec<String> = PROFILE_FILES.iter().map(|(p, _)| p.to_string()).collect();
    assert_eq!(embedded, on_disk);
}

#[test]
fn a_dry_run_writes_nothing_and_reports_what_a_real_run_creates() {
    for id in ["para", "school", "teacher"] {
        for lang in ["en", "de"] {
            let vault = TestDir::new("nixe-profile-dry-");
            let ids = [id.to_string()];
            let empty = snapshot(&vault);
            let planned = apply_all(None, &ids, Some(lang), &vault, true).unwrap();
            assert_eq!(snapshot(&vault), empty, "{id} {lang}: the dry run wrote");
            let real = apply_all(None, &ids, Some(lang), &vault, false).unwrap();
            assert_eq!(planned, real, "{id} {lang}");
            assert!(planned[0].paths.iter().all(|c| c.status == Status::Created));
        }
    }
}

#[test]
fn a_dry_run_in_a_vault_with_content_changes_nothing_and_matches_the_real_run() {
    let vault = TestDir::new("nixe-profile-dry-existing-");
    write(&vault, "Inbox/keep.md", "x");
    write(&vault, "AGENTS.md", "# Mine\n");
    write(
        &vault,
        ".nixe/config.json",
        r#"{"schemaVersion":1,"language":"de"}"#,
    );
    let ids = ["para".to_string()];
    let before = snapshot(&vault);
    let planned = apply_all(None, &ids, None, &vault, true).unwrap();
    assert_eq!(snapshot(&vault), before);
    assert_eq!(planned[0].status(AGENTS_FILE), Some(Status::Updated));
    assert_eq!(planned, apply_all(None, &ids, None, &vault, false).unwrap());
}

#[test]
fn a_dry_run_gives_the_refusal_of_a_real_run() {
    let vault = TestDir::new("nixe-profile-dry-refuse-");
    write(&vault, ".nixe/config.json", r#"{"language":"de"}"#);
    let before = snapshot(&vault);
    let ids = ["para".to_string()];
    let err = apply_all(None, &ids, Some("en"), &vault, true).unwrap_err();
    assert!(err.contains("refused"), "{err}");
    assert_eq!(snapshot(&vault), before);
    assert!(apply_all(None, &["nope".to_string()], None, &vault, true)
        .unwrap_err()
        .contains("unknown profile"));
    assert!(apply_all(None, &[], None, &vault, true).is_err());
}

#[test]
fn several_profiles_are_applied_in_turn_and_an_unknown_one_writes_nothing() {
    let vault = TestDir::new("nixe-profile-many-");
    let before = snapshot(&vault);
    let bad = ["para".to_string(), "nope".to_string()];
    assert!(apply_all(None, &bad, None, &vault, false).is_err());
    assert_eq!(snapshot(&vault), before);
    let ids = ["para".to_string(), "school".to_string()];
    let reports = apply_all(None, &ids, Some("en"), &vault, false).unwrap();
    assert_eq!(reports.len(), 2);
    assert_eq!(reports[0].profile, "para");
    assert_eq!(reports[1].profile, "school");
    let json = config_json(&vault);
    assert!(json["profiles"]["para"].is_u64() && json["profiles"]["school"].is_u64());
}

fn skills_ids(ids: &[&str]) -> Vec<String> {
    ids.iter().map(|s| s.to_string()).collect()
}

#[test]
fn a_welcome_note_is_written_per_profile_and_language() {
    for (id, language, name) in [
        ("para", "en", "Welcome.md"),
        ("para", "de", "Willkommen.md"),
        ("school", "de", "Willkommen.md"),
        ("teacher", "en", "Welcome.md"),
    ] {
        let dir = TestDir::new("nixe-welcome-");
        let ids = skills_ids(&[id]);
        let mut reports = apply_all(None, &ids, Some(language), &dir, false).unwrap();
        assert_eq!(reports[0].welcome.as_deref(), Some(name));
        let path = write_welcome(
            None,
            &ids,
            &mut reports,
            SkillsNote::Installing,
            &dir,
            false,
        )
        .unwrap()
        .unwrap();
        let text = read(&dir, &path);
        assert!(text.starts_with("# "), "{text}");
        assert!(text.contains("/vault-inbox"), "{text}");
        assert!(!text.contains("## Skills"), "{text}");
    }
}

#[test]
fn several_profiles_make_one_welcome_note_with_a_section_each() {
    let dir = TestDir::new("nixe-welcome-");
    let ids = skills_ids(&["school", "teacher"]);
    let mut reports = apply_all(None, &ids, Some("en"), &dir, false).unwrap();
    write_welcome(
        None,
        &ids,
        &mut reports,
        SkillsNote::Installing,
        &dir,
        false,
    )
    .unwrap();
    let text = read(&dir, "Welcome.md");
    assert_eq!(
        text.matches("\n# ").count() + usize::from(text.starts_with("# ")),
        1
    );
    assert!(text.contains("\n## School\n"), "{text}");
    assert!(text.contains("\n## Teacher\n"), "{text}");
    assert!(
        text.contains("/school-exam") && text.contains("/teach-unit"),
        "{text}"
    );
    assert!(text.contains("\n### Daily workflows\n"), "{text}");
}

#[test]
fn the_skills_section_says_how_to_install_later_or_from_a_computer() {
    let dir = TestDir::new("nixe-welcome-");
    let ids = skills_ids(&["teacher"]);
    let mut reports = apply_all(None, &ids, Some("en"), &dir, false).unwrap();
    write_welcome(None, &ids, &mut reports, SkillsNote::Later, &dir, false).unwrap();
    let text = read(&dir, "Welcome.md");
    assert!(
        text.contains("npx skills add GravionLabs/nixe --skill vault-setup vault-inbox vault-pdf teach-summary teach-unit teach-lesson teach-worksheet teach-exam -y"),
        "{text}"
    );
    let dir = TestDir::new("nixe-welcome-");
    let mut reports = apply_all(None, &ids, Some("de"), &dir, false).unwrap();
    write_welcome(None, &ids, &mut reports, SkillsNote::Computer, &dir, false).unwrap();
    assert!(read(&dir, "Willkommen.md").contains("von einem Computer aus"));
}

#[test]
fn an_unknown_skills_note_is_refused() {
    assert!(SkillsNote::parse(Some("later")).is_ok());
    assert!(SkillsNote::parse(Some("x")).is_err());
}

// Own profiles (#1241).

/// A manifest of an own profile with one asset of each kind.
fn own_manifest(id: &str) -> Value {
    serde_json::json!({
        "schemaVersion": 1,
        "id": id,
        "version": 2,
        "name": { "en": "Mine" },
        "description": { "en": "My vault." },
        "languages": ["en"],
        "roles": {
            "inbox": { "path": { "en": "In" } },
            "templates": { "path": { "en": "Forms" } }
        },
        "templates": [{ "asset": "templates/Idea.md", "name": { "en": "Idea.md" } }],
        "agents": { "asset": "AGENTS.md", "headings": ["## My vault"] },
        "welcome": { "asset": "Welcome.md", "name": { "en": "Start.md" } },
        "skills": ["vault-inbox"]
    })
}

/// Writes the own profile `id` below the app data folder and returns its folder.
fn own_profile(app_data: &Path, id: &str) -> PathBuf {
    let folder = app_data.join("profiles").join(id);
    write(&folder, "profile.json", &own_manifest(id).to_string());
    write(&folder, "assets/en/templates/Idea.md", "# Idea\n");
    write(&folder, "assets/en/AGENTS.md", "## My vault\n\nMine.\n");
    write(&folder, "assets/en/Welcome.md", "# Hello\n");
    folder
}

fn ids_of(list: &[ProfileInfo]) -> Vec<(&str, Source)> {
    list.iter().map(|p| (p.id.as_str(), p.source)).collect()
}

const BUILTIN: [(&str, Source); 3] = [
    ("para", Source::Builtin),
    ("school", Source::Builtin),
    ("teacher", Source::Builtin),
];

#[test]
fn without_the_folder_only_the_built_in_profiles_are_listed() {
    let app = TestDir::new("nixe-own-none-");
    let (found, faults) = list(Some(&app)).unwrap();
    assert_eq!(ids_of(&found), BUILTIN);
    assert!(faults.is_empty());
    assert!(!app.join("profiles").exists());
}

#[test]
fn own_profiles_follow_the_built_in_ones_by_id_and_apply() {
    let app = TestDir::new("nixe-own-apply-");
    own_profile(&app, "zeta");
    own_profile(&app, "alpha");
    write(&app, "profiles/.DS_Store", "x");
    write(&app, "profiles/readme.txt", "x");
    let (found, faults) = list(Some(&app)).unwrap();
    assert_eq!(faults, []);
    assert_eq!(
        ids_of(&found)[3..],
        [("alpha", Source::Own), ("zeta", Source::Own)]
    );

    let vault = TestDir::new("nixe-own-vault-");
    let ids = vec!["alpha".to_string()];
    let mut reports = apply_all(Some(&app), &ids, None, &vault, false).unwrap();
    write_welcome(
        Some(&app),
        &ids,
        &mut reports,
        SkillsNote::Later,
        &vault,
        false,
    )
    .unwrap();
    assert!(vault.join("In").is_dir());
    assert_eq!(read(&vault, "Forms/Idea.md"), "# Idea\n");
    assert!(read(&vault, "AGENTS.md").contains("## My vault\n\nMine."));
    assert!(read(&vault, "Start.md").starts_with("# Hello\n"));
    assert!(read(&vault, "Start.md").contains("--skill vault-inbox"));
    assert_eq!(config_json(&vault)["profiles"]["alpha"], 2);
    assert_eq!(skills_of(Some(&app), &ids).unwrap(), ["vault-inbox"]);
}

#[test]
fn a_language_with_a_region_finds_its_assets() {
    let app = TestDir::new("nixe-own-region-");
    let folder = own_profile(&app, "mine");
    let mut manifest = own_manifest("mine");
    manifest["languages"] = serde_json::json!(["en", "de-CH"]);
    write(&folder, "profile.json", &manifest.to_string());
    write(&folder, "assets/de-CH/templates/Idea.md", "# Idee\n");
    write(&folder, "assets/de-CH/AGENTS.md", "## My vault\n");
    write(&folder, "assets/de-CH/Welcome.md", "# Gruezi\n");
    let vault = TestDir::new("nixe-own-region-vault-");
    let ids = vec!["mine".to_string()];
    apply_all(Some(&app), &ids, Some("de-CH"), &vault, false).unwrap();
    assert_eq!(read(&vault, "Forms/Idea.md"), "# Idee\n");
}

#[test]
fn a_faulty_own_profile_is_reported_and_hides_no_other() {
    let app = TestDir::new("nixe-own-fault-");
    own_profile(&app, "good");
    // The schema: a field of the wrong type and a missing one.
    let mut manifest = own_manifest("wrong-type");
    manifest["version"] = "two".into();
    write(
        &own_profile(&app, "wrong-type"),
        "profile.json",
        &manifest.to_string(),
    );
    let mut manifest = own_manifest("no-name");
    manifest.as_object_mut().unwrap().remove("name");
    write(
        &own_profile(&app, "no-name"),
        "profile.json",
        &manifest.to_string(),
    );
    write(&app, "profiles/no-json/profile.json", "{");
    fs::create_dir_all(app.join("profiles/empty")).unwrap();
    write(
        &own_profile(&app, "other"),
        "profile.json",
        &own_manifest("renamed").to_string(),
    );
    write(
        &own_profile(&app, "para"),
        "profile.json",
        &own_manifest("para").to_string(),
    );
    fs::remove_file(own_profile(&app, "gone").join("assets/en/Welcome.md")).unwrap();
    fs::write(
        own_profile(&app, "binary").join("assets/en/Welcome.md"),
        [0xff, 0xfe],
    )
    .unwrap();
    fs::write(
        own_profile(&app, "huge").join("assets/en/Welcome.md"),
        vec![b'a'; OWN_FILE_LIMIT as usize + 1],
    )
    .unwrap();

    let (found, faults) = list(Some(&app)).unwrap();
    let mut expected = BUILTIN.to_vec();
    expected.push(("good", Source::Own));
    assert_eq!(ids_of(&found), expected);

    let expected = [
        ("binary", "assets/en/Welcome.md is not UTF-8"),
        ("empty", "profile.json is missing"),
        ("gone", "assets/en/Welcome.md is missing"),
        ("huge", "assets/en/Welcome.md is larger than 1 MiB"),
        ("no-json", "EOF"),
        ("no-name", "\"name\" is a required property"),
        ("other", "the id is renamed"),
        ("para", "the id para is reserved"),
        ("wrong-type", "/version"),
    ];
    assert_eq!(faults.len(), expected.len(), "{faults:?}");
    for (fault, (folder, reason)) in faults.iter().zip(expected) {
        assert_eq!(fault.folder, app.join("profiles").join(folder));
        assert!(fault.reason.contains(reason), "{fault}");
    }

    // The built-in profile keeps its id; asking for a faulty one says why.
    assert_eq!(
        find(Some(&app), "para").unwrap().info().source,
        Source::Builtin
    );
    assert!(find(Some(&app), "gone")
        .unwrap_err()
        .contains("Welcome.md is missing"));
    let vault = TestDir::new("nixe-own-fault-vault-");
    let ids = vec!["good".to_string(), "gone".to_string()];
    assert!(apply_all(Some(&app), &ids, None, &vault, false).is_err());
    assert!(tree(&vault).is_empty());
}

#[test]
fn an_asset_name_outside_the_vault_is_refused() {
    let app = TestDir::new("nixe-own-outside-");
    let folder = own_profile(&app, "mine");
    let mut manifest = own_manifest("mine");
    manifest["templates"][0]["name"]["en"] = "../out.md".into();
    write(&folder, "profile.json", &manifest.to_string());
    let (_, faults) = list(Some(&app)).unwrap();
    assert!(faults[0].reason.contains("/templates/0/name"), "{faults:?}");
}

#[cfg(unix)]
#[test]
fn a_symlink_is_refused() {
    use std::os::unix::fs::symlink;
    let app = TestDir::new("nixe-own-link-");
    let outside = TestDir::new("nixe-own-link-target-");
    write(&outside, "secret.md", "secret");

    let asset = own_profile(&app, "asset").join("assets/en/Welcome.md");
    fs::remove_file(&asset).unwrap();
    symlink(outside.join("secret.md"), &asset).unwrap();

    let folder = own_profile(&app, "folder").join("assets/en/templates");
    fs::remove_dir_all(&folder).unwrap();
    write(&outside, "templates/Idea.md", "x");
    symlink(outside.join("templates"), &folder).unwrap();

    let real = own_profile(&outside, "linked");
    symlink(real, app.join("profiles/linked")).unwrap();

    let (found, faults) = list(Some(&app)).unwrap();
    assert_eq!(ids_of(&found), BUILTIN);
    assert_eq!(faults.len(), 3, "{faults:?}");
    assert!(
        faults.iter().all(|f| f.reason.contains("symlink")),
        "{faults:?}"
    );
}

#[test]
fn a_path_of_an_own_file_never_leaves_the_folder() {
    let app = TestDir::new("nixe-own-dotdot-");
    write(&app, "secret.txt", "secret");
    let folder = own_profile(&app, "mine");
    let error = own_file(&folder, "assets/../../../secret.txt").unwrap_err();
    assert!(error.contains("leaves the profile folder"), "{error}");
    #[cfg(windows)]
    for path in [r"assets\..\..\..\secret.txt", "C:/secret.txt"] {
        let error = own_file(&folder, path).unwrap_err();
        assert!(error.contains("leaves the profile folder"), "{error}");
    }
}

/// The schema's `.` does not match a newline, so such an asset passes it.
#[cfg(unix)]
#[test]
fn an_asset_that_climbs_out_behind_a_newline_is_refused() {
    let app = TestDir::new("nixe-own-newline-");
    write(&app, "secret.txt", "secret");
    let folder = own_profile(&app, "evil");
    fs::create_dir(folder.join("assets/en/x\n")).unwrap();
    let mut manifest = own_manifest("evil");
    manifest["welcome"]["asset"] = "x\n/../../../../../secret.txt".into();
    write(&folder, "profile.json", &manifest.to_string());

    let (found, faults) = list(Some(&app)).unwrap();
    assert_eq!(ids_of(&found), BUILTIN);
    assert_eq!(faults.len(), 1, "{faults:?}");
    assert!(
        faults[0].reason.contains("leaves the profile folder"),
        "{faults:?}"
    );
}
