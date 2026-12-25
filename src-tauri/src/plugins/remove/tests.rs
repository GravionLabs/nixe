use std::fs;
use std::path::Path;

use super::*;
use crate::plugins::tests::{set, setup, write, MAIN};
use crate::plugins::{list_with, vault_key, PluginFolder, CONFIRMED_FILE};
#[cfg(unix)]
use crate::test_dir::TestDir;

fn remove(vault: &Path, store: &Path, id: &str) -> Result<(), String> {
    remove_with(vault, store, &vault_key(vault).unwrap(), id).map_err(|e| e.detail)
}

fn listed(vault: &Path, store: &Path) -> Vec<PluginFolder> {
    list_with(vault, store).unwrap().plugins
}

/// The ids of the list, each with whether it is enabled.
fn state(vault: &Path, store: &Path) -> Vec<(String, bool)> {
    listed(vault, store)
        .into_iter()
        .map(|p| (p.id, p.enabled))
        .collect()
}

fn read(path: &Path) -> String {
    fs::read_to_string(path).unwrap()
}

#[test]
fn removes_an_enabled_plugin_with_its_data_and_its_consent_and_no_other() {
    let (vault, store) = setup();
    let (second, _) = setup();
    set(&vault, &store, "demo", true).unwrap();
    set(&vault, &store, "other", true).unwrap();
    set(&second, &store, "demo", true).unwrap();
    write(&vault, ".nixe/plugins/demo/data.json", r#"{"a":1}"#);
    write(&vault, ".nixe/plugins/demo/lib/extra.js", "more");

    remove(&vault, &store, "demo").unwrap();

    assert!(!vault.join(".nixe/plugins/demo").exists());
    assert_eq!(read(&vault.join(".trash/demo/data.json")), r#"{"a":1}"#);
    assert_eq!(read(&vault.join(".trash/demo/lib/extra.js")), "more");
    assert_eq!(read(&vault.join(".trash/demo/main.js")), MAIN);
    assert_eq!(state(&vault, &store), [("other".to_string(), true)]);
    let ids = read(&vault.join(".nixe/local/plugins.json"));
    assert!(!ids.contains("demo") && ids.contains("other"), "{ids}");
    let confirmed = crate::plugins::read_confirmed(&store).unwrap();
    let here = &confirmed.vaults[&vault_key(&vault).unwrap()];
    assert_eq!(here.keys().collect::<Vec<_>>(), ["other"]);
    assert!(confirmed.vaults[&vault_key(&second).unwrap()].contains_key("demo"));
}

#[test]
fn a_removed_plugin_that_is_added_again_is_off() {
    let (vault, store) = setup();
    set(&vault, &store, "demo", true).unwrap();
    let manifest = read(&vault.join(".nixe/plugins/demo/manifest.json"));
    remove(&vault, &store, "demo").unwrap();

    // The same files again, and a vault file that names the id again.
    write(&vault, ".nixe/plugins/demo/manifest.json", &manifest);
    write(&vault, ".nixe/plugins/demo/main.js", MAIN);
    write(
        &vault,
        ".nixe/local/plugins.json",
        r#"{"enabled":["demo"]}"#,
    );
    let demo = listed(&vault, &store).remove(0);
    assert_eq!(
        (demo.id.as_str(), demo.enabled, demo.changed),
        ("demo", false, false)
    );
}

#[test]
fn removes_folders_that_are_listed_with_an_error() {
    let (vault, store) = setup();
    write(&vault, ".nixe/plugins/empty/readme.md", "no manifest");
    write(&vault, ".nixe/plugins/wrong-id/manifest.json", "{ no");
    write(&vault, ".nixe/plugins/no valid id/main.js", MAIN);
    for id in ["empty", "wrong-id", "no valid id"] {
        remove(&vault, &store, id).unwrap();
        assert!(vault.join(".trash").join(id).is_dir(), "{id}");
    }
    assert_eq!(
        state(&vault, &store),
        [("demo".to_string(), false), ("other".to_string(), false)]
    );
    // Nothing was enabled, so no state was written.
    assert!(!vault.join(".nixe/local").exists());
}

#[test]
fn a_taken_name_in_the_trash_gets_a_number() {
    let (vault, store) = setup();
    write(&vault, ".trash/demo/old.md", "deleted earlier");
    remove(&vault, &store, "demo").unwrap();
    assert!(vault.join(".trash/demo 2/main.js").is_file());
    assert_eq!(read(&vault.join(".trash/demo/old.md")), "deleted earlier");
}

#[cfg(unix)]
#[test]
fn moves_a_link_and_leaves_its_target() {
    let (vault, store) = setup();
    let outside = TestDir::new("nixe-plugins-outside-");
    write(&outside, "keep.md", "kept");
    let entry = vault.join(".nixe/plugins/linked");
    std::os::unix::fs::symlink(&*outside, &entry).unwrap();

    remove(&vault, &store, "linked").unwrap();

    assert!(fs::symlink_metadata(&entry).is_err());
    let moved = vault.join(".trash/linked");
    assert!(fs::symlink_metadata(&moved).unwrap().is_symlink());
    assert_eq!(read(&outside.join("keep.md")), "kept");
}

#[test]
fn refuses_a_name_that_is_no_entry_of_the_list_and_changes_nothing() {
    let (vault, store) = setup();
    set(&vault, &store, "demo", true).unwrap();
    write(&vault, ".nixe/plugins/.hidden/main.js", MAIN);
    write(&vault, ".nixe/plugins/file.txt", "no folder");
    let path = vault.join(".nixe/plugins/demo");
    let names = [
        "",
        ".",
        "..",
        ".hidden",
        "file.txt",
        "ghost",
        "Demo",
        "demo/",
        "demo/.",
        "./demo",
        "../plugins/demo",
        "demo/main.js",
        path.to_str().unwrap(),
    ];
    let before = state(&vault, &store);
    for name in names {
        let error = remove(&vault, &store, name).unwrap_err();
        assert!(
            error.contains("not a plugin of the list"),
            "{name}: {error}"
        );
    }
    assert_eq!(state(&vault, &store), before);
    assert!(vault.join(".nixe/plugins/.hidden/main.js").is_file());
    assert!(vault.join(".nixe/plugins/file.txt").is_file());
    assert!(!vault.join(".trash").exists());
}

#[test]
fn refuses_a_call_for_another_vault_than_the_open_one() {
    let (vault, store) = setup();
    let (open, _) = setup();
    set(&open, &store, "demo", true).unwrap();
    let key = vault_key(&vault).unwrap();
    assert!(remove_with(&open, &store, &key, "demo").is_err());
    assert_eq!(state(&open, &store)[0], ("demo".to_string(), true));
    assert!(vault.join(".nixe/plugins/demo").is_dir());
}

#[cfg(unix)]
#[test]
fn refuses_a_vault_whose_nixe_or_plugins_folder_is_a_link() {
    for linked in [".nixe", ".nixe/plugins"] {
        let (vault, store) = setup();
        set(&vault, &store, "demo", true).unwrap();
        let outside = TestDir::new("nixe-plugins-outside-");
        let target = outside.join("moved");
        fs::rename(vault.join(linked), &target).unwrap();
        std::os::unix::fs::symlink(&target, vault.join(linked)).unwrap();
        let confirmed = read(&store.join(CONFIRMED_FILE));
        let ids = read(&vault.join(".nixe/local/plugins.json"));

        assert!(remove(&vault, &store, "demo").is_err(), "{linked}");

        assert!(vault.join(".nixe/plugins/demo/main.js").is_file());
        assert_eq!(read(&store.join(CONFIRMED_FILE)), confirmed);
        assert_eq!(read(&vault.join(".nixe/local/plugins.json")), ids);
        assert!(!vault.join(".trash").exists());
    }
}

#[test]
fn a_move_that_fails_leaves_the_plugin_off_and_listed() {
    let (vault, store) = setup();
    set(&vault, &store, "demo", true).unwrap();
    write(&vault, ".trash", "no folder");

    assert!(remove(&vault, &store, "demo").is_err());

    assert!(vault.join(".nixe/plugins/demo/main.js").is_file());
    assert_eq!(state(&vault, &store)[0], ("demo".to_string(), false));
    assert!(!read(&vault.join(".nixe/local/plugins.json")).contains("demo"));
}

#[test]
fn confirmations_that_cannot_be_read_stop_before_the_move() {
    let (vault, store) = setup();
    set(&vault, &store, "demo", true).unwrap();
    write(&store, CONFIRMED_FILE, "{ no");

    assert!(remove(&vault, &store, "demo").is_err());

    assert!(vault.join(".nixe/plugins/demo/main.js").is_file());
    assert_eq!(state(&vault, &store)[0], ("demo".to_string(), false));
    assert!(!vault.join(".trash").exists());
}
