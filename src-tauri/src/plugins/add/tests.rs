use std::fs;
use std::path::Path;

use super::*;
use crate::plugins::tests::{set, setup, write, MAIN};
use crate::plugins::{list_with, vault_key, PluginFolder};
use crate::test_dir::TestDir;

const MANIFEST: &str = r#"{"id":"added","name":"Added","version":"1.0.0"}"#;

/// A folder that holds the plugin `added` with styles and data, and the grant of the dialog.
fn source() -> (TestDir, Access) {
    let dir = TestDir::new("nixe-plugins-source-");
    write(&dir, "manifest.json", MANIFEST);
    write(&dir, "main.js", MAIN);
    write(&dir, "styles.css", "body {}");
    write(&dir, "data.json", "{}");
    write(&dir, "README.md", "about");
    write(&dir, "lib/extra.js", "more");
    let access = Access::default();
    access.grant(&dir);
    (dir, access)
}

fn add(access: &Access, vault: &Path, store: &Path, chosen: &Path) -> Result<(), String> {
    let key = vault_key(vault).unwrap();
    add_with(access, vault, store, &key, chosen).map_err(|e| e.detail)
}

/// The names in `dir`, hidden ones too, sorted.
fn names(dir: &Path) -> Vec<String> {
    let mut names: Vec<_> = fs::read_dir(dir)
        .unwrap()
        .map(|e| e.unwrap().file_name().into_string().unwrap())
        .collect();
    names.sort();
    names
}

fn plugins(vault: &Path) -> Vec<String> {
    names(&vault.join(".nixe/plugins"))
}

fn listed(vault: &Path, store: &Path) -> PluginFolder {
    list_with(vault, store)
        .unwrap()
        .plugins
        .into_iter()
        .find(|p| p.id == "added")
        .unwrap()
}

/// Adds the source and expects a refusal that says `reason` and writes nothing.
fn refused(source: &Path, access: &Access, reason: &str) {
    let (vault, store) = setup();
    let error = add(access, &vault, &store, source).unwrap_err();
    assert!(error.contains(reason), "{error}");
    assert_eq!(plugins(&vault), ["demo", "other"], "{reason}");
}

#[test]
fn copies_the_three_files_and_nothing_else_and_leaves_the_plugin_off() {
    let (vault, store) = setup();
    let (source, access) = source();
    add(&access, &vault, &store, &source).unwrap();

    let target = vault.join(".nixe/plugins/added");
    assert_eq!(names(&target), ["main.js", "manifest.json", "styles.css"]);
    for name in names(&target) {
        assert_eq!(
            fs::read(target.join(&name)).unwrap(),
            fs::read(source.join(&name)).unwrap()
        );
    }
    assert_eq!(plugins(&vault), ["added", "demo", "other"]);
    let folder = listed(&vault, &store);
    assert!(!folder.enabled && !folder.changed);
    assert_eq!(folder.fault, None);
}

#[test]
fn styles_are_optional_and_a_vault_without_plugins_gets_the_folder() {
    let vault = TestDir::new("nixe-plugins-empty-");
    let store = TestDir::new("nixe-plugins-app-");
    let (source, access) = source();
    fs::remove_file(source.join("styles.css")).unwrap();
    add(&access, &vault, &store, &source).unwrap();
    assert_eq!(
        names(&vault.join(".nixe/plugins/added")),
        ["main.js", "manifest.json"]
    );
}

/// The same files under the same id, after the user removed the folder by hand: still off.
#[test]
fn a_plugin_that_was_enabled_before_needs_the_confirmation_again() {
    let (vault, store) = setup();
    let (source, access) = source();
    add(&access, &vault, &store, &source).unwrap();
    set(&vault, &store, "added", true).unwrap();
    set(&vault, &store, "demo", true).unwrap();
    assert!(listed(&vault, &store).enabled);
    fs::remove_dir_all(vault.join(".nixe/plugins/added")).unwrap();

    add(&access, &vault, &store, &source).unwrap();

    let named = fs::read_to_string(vault.join(".nixe/local/plugins.json")).unwrap();
    assert!(named.contains("added"), "{named}");
    let folder = listed(&vault, &store);
    assert!(!folder.enabled && !folder.changed);
    let demo = list_with(&vault, &store).unwrap().plugins;
    assert!(demo.iter().any(|p| p.id == "demo" && p.enabled));
}

#[test]
fn refuses_a_folder_the_user_did_not_choose_and_another_vault() {
    let (source, access) = source();
    refused(
        &source,
        &Access::default(),
        "not in a folder or file that was chosen",
    );

    let (vault, store) = setup();
    let (other, _) = setup();
    let key = vault_key(&other).unwrap();
    let error = add_with(&access, &vault, &store, &key, &source).unwrap_err();
    assert_eq!(error.detail, "another vault is open");
    assert_eq!(plugins(&vault), ["demo", "other"]);
}

#[test]
fn refuses_a_manifest_that_is_missing_or_not_valid() {
    let (source, access) = source();
    fs::remove_file(source.join("manifest.json")).unwrap();
    refused(&source, &access, "the folder has no manifest.json");

    let long = "a".repeat(MAX_ID_LEN + 1);
    for (manifest, reason) in [
        ("{ no".to_string(), "is not valid JSON"),
        ("[]".to_string(), "no valid value for: id"),
        (
            r#"{"name":"A","version":"1"}"#.to_string(),
            "no valid value for: id",
        ),
        (
            r#"{"id":"added","version":"1"}"#.to_string(),
            "no valid value for: name",
        ),
        (
            r#"{"id":"added","name":"A","version":""}"#.to_string(),
            "no valid value for: version",
        ),
        (
            r#"{"id":"added","name":1,"version":"1"}"#.to_string(),
            "no valid value for: name",
        ),
        (
            r#"{"id":"../x","name":"A","version":"1"}"#.to_string(),
            "no valid value for: id",
        ),
        (
            r#"{"id":".x","name":"A","version":"1"}"#.to_string(),
            "no valid value for: id",
        ),
        (
            format!(r#"{{"id":"{long}","name":"A","version":"1"}}"#),
            "no valid value for: id",
        ),
    ] {
        write(&source, "manifest.json", &manifest);
        refused(&source, &access, reason);
    }
}

#[test]
fn refuses_a_missing_main_and_a_file_that_is_no_regular_file_or_too_large() {
    let (dir, access) = source();
    fs::remove_file(dir.join("main.js")).unwrap();
    refused(&dir, &access, "the folder has no main.js");

    for (name, max) in [
        ("manifest.json", MAX_BYTES),
        ("main.js", MAX_CODE_BYTES),
        ("styles.css", MAX_CODE_BYTES),
    ] {
        let (dir, access) = source();
        let file = fs::File::create(dir.join(name)).unwrap();
        file.set_len(max + 1).unwrap();
        refused(&dir, &access, &format!("{name}: too large"));

        fs::remove_file(dir.join(name)).unwrap();
        fs::create_dir(dir.join(name)).unwrap();
        refused(&dir, &access, &format!("{name}: not a regular file"));
    }
}

#[cfg(unix)]
#[test]
fn refuses_a_linked_folder_and_a_linked_file() {
    use std::os::unix::fs::symlink;

    let (dir, access) = source();
    let links = TestDir::new("nixe-plugins-links-");
    symlink(&*dir, links.join("plugin")).unwrap();
    access.grant(&links);
    refused(
        &links.join("plugin"),
        &access,
        "the chosen folder is a link",
    );
    refused(
        &links.join("plugin/"),
        &access,
        "the chosen folder is a link",
    );

    for name in CODE_FILES {
        let (dir, access) = source();
        fs::rename(dir.join(name), dir.join("real")).unwrap();
        symlink(dir.join("real"), dir.join(name)).unwrap();
        refused(&dir, &access, &format!("{name}: is a link"));
    }
}

#[cfg(unix)]
#[test]
fn refuses_a_vault_whose_nixe_or_plugins_folder_is_a_link() {
    for linked in [".nixe", ".nixe/plugins"] {
        let (vault, store) = setup();
        let (source, access) = source();
        let outside = TestDir::new("nixe-plugins-outside-");
        fs::remove_dir_all(vault.join(linked)).unwrap();
        std::os::unix::fs::symlink(&*outside, vault.join(linked)).unwrap();
        let error = add(&access, &vault, &store, &source).unwrap_err();
        assert!(error.contains("not a folder of the vault"), "{error}");
        assert!(names(&outside).is_empty(), "{linked}");
    }
}

#[test]
fn refuses_an_id_that_has_an_entry_and_overwrites_nothing() {
    let (vault, store) = setup();
    let (source, access) = source();
    // A folder, then a file of that name.
    write(&vault, ".nixe/plugins/added/main.js", "old");
    let error = add(&access, &vault, &store, &source).unwrap_err();
    assert_eq!(error, "the vault already has a plugin with the id added");
    assert_eq!(names(&vault.join(".nixe/plugins/added")), ["main.js"]);
    let main = vault.join(".nixe/plugins/added/main.js");
    assert_eq!(fs::read_to_string(main).unwrap(), "old");

    fs::remove_dir_all(vault.join(".nixe/plugins/added")).unwrap();
    write(&vault, ".nixe/plugins/added", "a file");
    assert!(add(&access, &vault, &store, &source).is_err());
    assert_eq!(plugins(&vault), ["added", "demo", "other"]);
}

/// A failure after the files were written: the confirmations cannot be read.
#[test]
fn a_failure_leaves_neither_the_plugin_nor_the_temporary_folder() {
    let (vault, store) = setup();
    let (source, access) = source();
    write(&store, CONFIRMED_FILE, "{ no");
    assert!(add(&access, &vault, &store, &source).is_err());
    assert_eq!(plugins(&vault), ["demo", "other"]);
}
