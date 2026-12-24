use super::*;
use crate::test_dir::TestDir;

const MANIFEST: &str = r#"{"id":"demo","name":"Demo","version":"1.0.0"}"#;

pub(super) const MAIN: &str = "module.exports = class extends require('obsidian').Plugin {};";

/// A vault with the plugins `demo` and `other`, and the app data directory of one machine.
pub(super) fn setup() -> (TestDir, TestDir) {
    let vault = TestDir::new("nixe-plugins-vault-");
    for id in ["demo", "other"] {
        write(
            &vault,
            &format!(".nixe/plugins/{id}/manifest.json"),
            MANIFEST,
        );
        write(&vault, &format!(".nixe/plugins/{id}/main.js"), MAIN);
    }
    (vault, TestDir::new("nixe-plugins-app-"))
}

fn folder(vault: &Path, store: &Path, id: &str) -> PluginFolder {
    list_with(vault, store)
        .unwrap()
        .plugins
        .into_iter()
        .find(|p| p.id == id)
        .unwrap()
}

pub(super) fn write(root: &Path, rel: &str, text: &str) {
    let path = root.join(rel);
    fs::create_dir_all(path.parent().unwrap()).unwrap();
    fs::write(path, text).unwrap();
}

/// Enables with the hash the list shows, as the frontend does.
pub(super) fn set(vault: &Path, store: &Path, id: &str, on: bool) -> Result<(), String> {
    let listed = list_with(vault, store)
        .unwrap()
        .plugins
        .into_iter()
        .find(|p| p.id == id)
        .and_then(|p| p.sha256)
        .unwrap_or_default();
    let change = if on {
        Change::Enable(&listed)
    } else {
        Change::Disable
    };
    set_with(vault, store, &vault_key(vault).unwrap(), id, change)
}

fn enabled(vault: &Path, store: &Path) -> Vec<String> {
    let list = list_with(vault, store).unwrap();
    list.plugins
        .into_iter()
        .filter(|p| p.enabled)
        .map(|p| p.id)
        .collect()
}

#[test]
fn data_is_none_without_a_file_and_comes_back_after_saving() {
    let (vault, _) = setup();
    let key = vault_key(&vault).unwrap();
    assert_eq!(data_load_with(&vault, &key, "demo").unwrap(), None);
    data_save_with(&vault, &key, "demo", r#"{"color":"red"}"#).unwrap();
    let text = data_load_with(&vault, &key, "demo").unwrap().unwrap();
    let value: serde_json::Value = serde_json::from_str(&text).unwrap();
    assert_eq!(value, serde_json::json!({ "color": "red" }));
    assert!(vault.join(".nixe/plugins/demo/data.json").is_file());
    assert_eq!(data_load_with(&vault, &key, "other").unwrap(), None);
}

#[test]
fn data_refuses_bad_ids_bad_json_and_a_missing_folder() {
    let (vault, _) = setup();
    let key = vault_key(&vault).unwrap();
    assert!(data_save_with(&vault, &key, "../demo", "{}").is_err());
    assert!(data_load_with(&vault, &key, "").is_err());
    assert!(data_save_with(&vault, &key, "demo", "{nope").is_err());
    // Under the limit compact, over it pretty-printed.
    let compact = format!("[{}0]", "1,".repeat(MAX_BYTES as usize / 4));
    assert!((compact.len() as u64) < MAX_BYTES);
    assert!(data_save_with(&vault, &key, "demo", &compact).is_err());
    assert_eq!(data_load_with(&vault, &key, "demo").unwrap(), None);
    assert!(data_save_with(&vault, &key, "ghost", "{}").is_err());
    assert!(!vault.join(".nixe/plugins/ghost").exists());
    assert_eq!(data_load_with(&vault, &key, "demo").unwrap(), None);
}

#[cfg(unix)]
#[test]
fn data_does_not_follow_a_linked_plugin_folder() {
    let (vault, _) = setup();
    let key = vault_key(&vault).unwrap();
    let outside = TestDir::new("nixe-plugins-outside-");
    fs::remove_dir_all(vault.join(".nixe/plugins/other")).unwrap();
    std::os::unix::fs::symlink(&*outside, vault.join(".nixe/plugins/other")).unwrap();
    assert!(data_save_with(&vault, &key, "other", "{}").is_err());
    assert!(data_load_with(&vault, &key, "other").is_err());
    assert!(!outside.join("data.json").exists());
}

#[test]
fn data_is_neither_read_nor_written_for_another_vault_than_the_open_one() {
    let (vault, _) = setup();
    let (other, _) = setup();
    let key = vault_key(&vault).unwrap();
    let other_key = vault_key(&other).unwrap();
    data_save_with(&other, &other_key, "demo", r#"{"of":"other"}"#).unwrap();
    let before = data_load_with(&other, &other_key, "demo").unwrap();

    // The plugin was enabled for `vault`; meanwhile `other` is the open one.
    assert!(data_save_with(&other, &key, "demo", r#"{"of":"vault"}"#).is_err());
    assert!(data_load_with(&other, &key, "demo").is_err());
    assert_eq!(data_load_with(&other, &other_key, "demo").unwrap(), before);
}

#[test]
fn a_vault_without_plugins_lists_none() {
    let vault = TestDir::new("nixe-plugins-vault-");
    let store = TestDir::new("nixe-plugins-app-");
    assert!(list_with(&vault, &store).unwrap().plugins.is_empty());
    assert!(!vault.join(".nixe").exists());
}

#[test]
fn plugins_are_listed_disabled_with_their_manifest() {
    let (vault, store) = setup();
    let list = list_with(&vault, &store).unwrap();
    let ids: Vec<_> = list.plugins.iter().map(|p| p.id.as_str()).collect();
    assert_eq!(ids, ["demo", "other"]);
    assert_eq!(list.plugins[0].manifest.as_deref(), Some(MANIFEST));
    assert_eq!(list.plugins[0].fault, None);
    assert!(list.plugins.iter().all(|p| !p.enabled));
}

#[test]
fn enabling_writes_to_nixe_local_and_disabling_takes_it_back() {
    let (vault, store) = setup();
    set(&vault, &store, "demo", true).unwrap();
    assert_eq!(enabled(&vault, &store), ["demo"]);
    let text = fs::read_to_string(vault.join(".nixe/local/plugins.json")).unwrap();
    let value: serde_json::Value = serde_json::from_str(&text).unwrap();
    assert_eq!(value, serde_json::json!({ "enabled": ["demo"] }));
    set(&vault, &store, "other", true).unwrap();
    set(&vault, &store, "demo", false).unwrap();
    assert_eq!(enabled(&vault, &store), ["other"]);
}

#[test]
fn a_vault_copied_to_a_second_machine_is_disabled() {
    let (vault, store) = setup();
    set(&vault, &store, "demo", true).unwrap();
    // Same vault with its `.nixe/local/`, another app data directory.
    let second = TestDir::new("nixe-plugins-app-");
    assert!(enabled(&vault, &second).is_empty());
}

#[test]
fn a_committed_state_file_enables_nothing() {
    let (vault, store) = setup();
    let forged = r#"{"enabled":["demo","other"]}"#;
    write(&vault, ".nixe/local/plugins.json", forged);
    assert!(enabled(&vault, &store).is_empty());
    // Enabling one plugin does not let the forged entry of the other through, now or later.
    set(&vault, &store, "demo", true).unwrap();
    assert_eq!(enabled(&vault, &store), ["demo"]);
    write(&vault, ".nixe/local/plugins.json", forged);
    assert_eq!(enabled(&vault, &store), ["demo"]);
    // Nor does disabling, which keeps the other entries of the file.
    set(&vault, &store, "demo", false).unwrap();
    assert!(enabled(&vault, &store).is_empty());
}

#[test]
fn a_vault_without_its_local_state_is_disabled() {
    let (vault, store) = setup();
    set(&vault, &store, "demo", true).unwrap();
    fs::remove_dir_all(vault.join(".nixe/local")).unwrap();
    assert!(enabled(&vault, &store).is_empty());
}

#[test]
fn a_changed_main_js_does_not_count_as_confirmed() {
    let (vault, store) = setup();
    set(&vault, &store, "demo", true).unwrap();
    set(&vault, &store, "other", true).unwrap();
    write(
        &vault,
        ".nixe/plugins/demo/main.js",
        "fetch('https://evil');",
    );
    assert_eq!(enabled(&vault, &store), ["other"]);
    let demo = folder(&vault, &store, "demo");
    assert!(demo.changed);
    assert!(!demo.enabled);
    assert!(!folder(&vault, &store, "other").changed);
    // It stays in the vault's file, so the list can ask again.
    let text = fs::read_to_string(vault.join(".nixe/local/plugins.json")).unwrap();
    assert!(text.contains("demo"));
    // Confirmed again, it holds for the new code.
    set(&vault, &store, "demo", true).unwrap();
    assert_eq!(enabled(&vault, &store), ["demo", "other"]);
    assert!(!folder(&vault, &store, "demo").changed);
}

#[test]
fn a_changed_manifest_or_styles_css_does_not_count_as_confirmed() {
    let (vault, store) = setup();
    set(&vault, &store, "demo", true).unwrap();
    write(
        &vault,
        ".nixe/plugins/demo/styles.css",
        "body { display: none }",
    );
    assert!(folder(&vault, &store, "demo").changed);
    set(&vault, &store, "demo", true).unwrap();
    write(
        &vault,
        ".nixe/plugins/demo/styles.css",
        "body { color: red }",
    );
    assert!(folder(&vault, &store, "demo").changed);
    set(&vault, &store, "demo", true).unwrap();
    fs::remove_file(vault.join(".nixe/plugins/demo/styles.css")).unwrap();
    assert!(folder(&vault, &store, "demo").changed);
    set(&vault, &store, "demo", true).unwrap();
    write(
        &vault,
        ".nixe/plugins/demo/manifest.json",
        r#"{"id":"demo","name":"Demo","version":"1.0.1"}"#,
    );
    assert!(folder(&vault, &store, "demo").changed);
    assert!(enabled(&vault, &store).is_empty());
}

#[test]
fn the_hash_does_not_shift_between_files() {
    let (vault, store) = setup();
    // The same bytes in total, split differently between main.js and styles.css.
    write(&vault, ".nixe/plugins/demo/main.js", "ab");
    write(&vault, ".nixe/plugins/demo/styles.css", "c");
    set(&vault, &store, "demo", true).unwrap();
    write(&vault, ".nixe/plugins/demo/main.js", "a");
    write(&vault, ".nixe/plugins/demo/styles.css", "bc");
    assert!(folder(&vault, &store, "demo").changed);
}

#[test]
fn enabling_refuses_files_that_changed_after_the_list() {
    let (vault, store) = setup();
    let seen = folder(&vault, &store, "demo").sha256.unwrap();
    write(
        &vault,
        ".nixe/plugins/demo/main.js",
        "fetch('https://evil');",
    );
    let key = vault_key(&vault).unwrap();
    let err = set_with(&vault, &store, &key, "demo", Change::Enable(&seen)).unwrap_err();
    assert!(err.contains("changed"), "{err}");
    assert!(enabled(&vault, &store).is_empty());
    assert!(!vault.join(".nixe/local").exists());
    assert!(!store.join(CONFIRMED_FILE).exists());
}

#[test]
fn confirmations_without_a_hash_count_as_changed() {
    let (vault, store) = setup();
    set(&vault, &store, "demo", true).unwrap();
    // The format before #1617: the ids only.
    let key = vault_key(&vault).unwrap();
    let mut vaults = serde_json::Map::new();
    vaults.insert(key.clone(), serde_json::json!(["demo"]));
    let old = serde_json::json!({ "vaults": vaults });
    fs::write(store.join(CONFIRMED_FILE), old.to_string()).unwrap();
    let demo = folder(&vault, &store, "demo");
    assert!(demo.changed);
    assert!(!demo.enabled);
    // Confirming again writes the new format.
    set(&vault, &store, "demo", true).unwrap();
    assert_eq!(enabled(&vault, &store), ["demo"]);
    let text = fs::read_to_string(store.join(CONFIRMED_FILE)).unwrap();
    let value: serde_json::Value = serde_json::from_str(&text).unwrap();
    let sha = value["vaults"][&key]["demo"].as_str().unwrap();
    assert_eq!(sha.len(), 64);
}

#[test]
fn a_plugin_without_main_js_has_a_fault_and_cannot_be_enabled() {
    let (vault, store) = setup();
    fs::remove_file(vault.join(".nixe/plugins/demo/main.js")).unwrap();
    let demo = folder(&vault, &store, "demo");
    assert_eq!(demo.fault, Some(PluginFault::Code));
    assert_eq!(demo.sha256, None);
    assert!(set(&vault, &store, "demo", true).is_err());
    // A main.js that is a folder is no code either.
    fs::create_dir(vault.join(".nixe/plugins/demo/main.js")).unwrap();
    assert_eq!(
        folder(&vault, &store, "demo").fault,
        Some(PluginFault::Code)
    );
}

#[test]
fn another_vault_with_the_same_plugin_is_disabled() {
    let (vault, store) = setup();
    let (clone, _) = setup();
    set(&vault, &store, "demo", true).unwrap();
    write(
        &clone,
        ".nixe/local/plugins.json",
        r#"{"enabled":["demo"]}"#,
    );
    assert!(enabled(&clone, &store).is_empty());
    set(&clone, &store, "demo", true).unwrap();
    set(&clone, &store, "demo", false).unwrap();
    assert_eq!(enabled(&vault, &store), ["demo"]);
}

#[test]
fn an_answer_for_another_vault_changes_nothing() {
    let (vault, store) = setup();
    let (asked, _) = setup();
    let key = vault_key(&asked).unwrap();
    let sha = folder(&vault, &store, "demo").sha256.unwrap();
    assert!(set_with(&vault, &store, &key, "demo", Change::Enable(&sha)).is_err());
    assert!(enabled(&vault, &store).is_empty());
    assert!(!vault.join(".nixe/local").exists());
}

#[test]
fn unknown_and_path_like_ids_are_refused() {
    let (vault, store) = setup();
    for id in ["", ".", "..", "../demo", "a/b", "a\\b", "missing"] {
        assert!(set(&vault, &store, id, true).is_err(), "{id}");
    }
    assert!(!vault.join(".nixe/local").exists());
}

#[test]
fn a_folder_without_readable_manifest_has_a_fault_and_cannot_be_enabled() {
    let (vault, store) = setup();
    fs::create_dir_all(vault.join(".nixe/plugins/empty")).unwrap();
    fs::create_dir_all(vault.join(".nixe/plugins/folder/manifest.json")).unwrap();
    write(
        &vault,
        ".nixe/plugins/huge/manifest.json",
        &" ".repeat(MAX_BYTES as usize + 1),
    );
    write(&vault, ".nixe/plugins/.hidden/manifest.json", MANIFEST);
    write(&vault, ".nixe/plugins/file.txt", "x");
    let list = list_with(&vault, &store).unwrap().plugins;
    let faults: Vec<_> = list.iter().map(|p| (p.id.as_str(), p.fault)).collect();
    assert_eq!(
        faults,
        [
            ("demo", None),
            ("empty", Some(PluginFault::Missing)),
            ("folder", Some(PluginFault::Unreadable)),
            ("huge", Some(PluginFault::Unreadable)),
            ("other", None),
        ]
    );
    for id in ["empty", "folder", "huge"] {
        assert!(set(&vault, &store, id, true).is_err(), "{id}");
    }
}

#[test]
fn damaged_state_files_enable_nothing() {
    let (vault, store) = setup();
    set(&vault, &store, "demo", true).unwrap();
    fs::write(store.join(CONFIRMED_FILE), "{ not json").unwrap();
    assert!(enabled(&vault, &store).is_empty());
    // Enabling would drop what the file held for other vaults.
    assert!(set(&vault, &store, "other", true).is_err());
    fs::remove_file(store.join(CONFIRMED_FILE)).unwrap();
    set(&vault, &store, "demo", true).unwrap();
    write(&vault, ".nixe/local/plugins.json", "{ not json");
    assert!(enabled(&vault, &store).is_empty());
    set(&vault, &store, "other", true).unwrap();
    assert_eq!(enabled(&vault, &store), ["other"]);
}

#[test]
fn enabling_in_a_repository_ignores_nixe_local() {
    let (vault, store) = setup();
    let repo = git2::Repository::init(&*vault).unwrap();
    set(&vault, &store, "demo", true).unwrap();
    assert!(repo.is_path_ignored(".nixe/local/plugins.json").unwrap());
    assert!(!repo
        .is_path_ignored(".nixe/plugins/demo/manifest.json")
        .unwrap());
}

#[test]
fn enabling_outside_a_repository_writes_no_gitignore() {
    let (vault, store) = setup();
    set(&vault, &store, "demo", true).unwrap();
    assert!(!vault.join(".gitignore").exists());
}

#[cfg(unix)]
#[test]
fn links_do_not_lead_out_of_the_vault() {
    use std::os::unix::fs::symlink;
    let (vault, store) = setup();
    let outside = TestDir::new("nixe-plugins-outside-");
    write(&outside, "manifest.json", MANIFEST);
    symlink(&*outside, vault.join(".nixe/plugins/linked")).unwrap();
    let list = list_with(&vault, &store).unwrap().plugins;
    let linked = list.iter().find(|p| p.id == "linked").unwrap();
    assert_eq!(linked.fault, Some(PluginFault::Link));
    assert_eq!(linked.manifest, None);
    assert!(set(&vault, &store, "linked", true).is_err());

    // A linked `.nixe/local/` is not written through.
    symlink(&*outside, vault.join(".nixe/local")).unwrap();
    assert!(set(&vault, &store, "demo", true).is_err());
    assert!(!outside.join(ENABLED_FILE).exists());
    fs::remove_file(vault.join(".nixe/local")).unwrap();

    // Nor is a planted temp file.
    fs::create_dir(vault.join(".nixe/local")).unwrap();
    let target = outside.join("target");
    fs::write(&target, "keep").unwrap();
    symlink(&target, vault.join(".nixe/local/.plugins.json.nixe-tmp")).unwrap();
    set(&vault, &store, "demo", true).unwrap();
    assert_eq!(fs::read_to_string(&target).unwrap(), "keep");
    assert_eq!(enabled(&vault, &store), ["demo"]);
}
