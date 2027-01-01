//! The setup of the updater (#1194): the app updates itself through `tauri-plugin-helix`, and a wrong
//! setup ships to every user without an error at build time.

use serde_json::Value;

fn read(path: &str) -> String {
    let path = format!("{}/{path}", env!("CARGO_MANIFEST_DIR"));
    std::fs::read_to_string(&path).unwrap_or_else(|e| panic!("{path}: {e}"))
}

fn json(path: &str) -> Value {
    serde_json::from_str(&read(path)).expect("valid JSON")
}

/// The plugin has storage commands that Nixe does not use, so `helix:default` is too much.
#[test]
fn the_desktop_capability_grants_only_the_update_commands() {
    let capability = json("capabilities/desktop.json");
    let granted: Vec<&str> = capability["permissions"]
        .as_array()
        .expect("permissions")
        .iter()
        .filter_map(Value::as_str)
        .collect();
    let helix: Vec<&str> = granted
        .iter()
        .copied()
        .filter(|p| p.starts_with("helix:"))
        .collect();
    assert_eq!(
        helix,
        ["helix:allow-update-check", "helix:allow-update-install"]
    );
    assert!(!granted.iter().any(|p| p.starts_with("updater:")));
    // The restart after a language change.
    assert!(granted.contains(&"process:allow-restart"));
}

/// The plugin sets `tauri-plugin-updater` up itself; a second registration is an error at startup.
#[test]
fn nixe_registers_the_helix_plugin_and_not_the_updater() {
    let lib = read("src/lib.rs");
    let registration = ".plugin(commands::release::helix_plugin())";
    assert_eq!(lib.matches(registration).count(), 1);
    assert!(!lib.contains("tauri_plugin_helix::"));
    assert!(read("src/commands/release.rs").contains("tauri_plugin_helix::Builder::default()"));
    assert!(!lib.contains("tauri_plugin_updater::"));
}

/// The frontend calls commands of the crate, so both come from one release of helix.
#[test]
fn the_helix_crate_has_the_version_of_the_npm_packages() {
    let package = json("../package.json");
    let version = package["dependencies"]["@gravionlabs/helix-tauri"]
        .as_str()
        .expect("helix-tauri is a dependency");
    assert_eq!(package["dependencies"]["@gravionlabs/helix-app"], version);
    let tag = format!("tag = \"v{version}\"");
    assert!(
        read("Cargo.toml")
            .lines()
            .any(|l| l.starts_with("tauri-plugin-helix =") && l.contains(&tag)),
        "tauri-plugin-helix is not at {tag}"
    );
}

/// The plugin and `helix:allow-release-notes` are on every platform, so a crate of one target only
/// breaks the build of the phone apps (#2226), which a pull request may skip.
#[test]
fn the_helix_crate_is_a_dependency_of_every_platform() {
    let manifest = read("Cargo.toml");
    let every_platform = manifest
        .lines()
        .skip_while(|l| *l != "[dependencies]")
        .skip(1)
        .take_while(|l| !l.starts_with('['));
    assert_eq!(
        every_platform
            .filter(|l| l.starts_with("tauri-plugin-helix ="))
            .count(),
        1
    );
}

/// The crate turns the updater off for an identifier that ends in `.rc`, and an RC build of Nixe
/// keeps the manual check; without the config every check fails.
#[test]
fn the_updater_is_on_in_every_build() {
    let config = json("tauri.conf.json");
    assert_eq!(config["identifier"], "dev.nixe.app");
    assert!(json("tauri.release.conf.json")["identifier"].is_null());
    let updater = &config["plugins"]["updater"];
    assert!(updater["pubkey"].as_str().is_some_and(|k| !k.is_empty()));
    assert!(updater["endpoints"]
        .as_array()
        .is_some_and(|e| !e.is_empty()));
}

/// The plugin is registered and granted on the phones too (the release notes), so a target table
/// would break their builds, which no desktop check sees.
#[test]
fn the_helix_plugin_is_a_dependency_on_every_platform() {
    let manifest = read("Cargo.toml");
    let section = manifest
        .lines()
        .take_while(|l| !l.starts_with("tauri-plugin-helix ="))
        .filter(|l| l.starts_with('['))
        .last();
    assert_eq!(section, Some("[dependencies]"));
}
