//! The system back of Android ends the app (#1531): without the plugin or the permission the call of the
//! frontend fails on the device, and nothing says so at build time.

use serde_json::Value;

fn read(path: &str) -> String {
    let path = format!("{}/{path}", env!("CARGO_MANIFEST_DIR"));
    std::fs::read_to_string(&path).unwrap_or_else(|e| panic!("{path}: {e}"))
}

#[test]
fn android_may_only_exit_the_process() {
    let capability: Value =
        serde_json::from_str(&read("capabilities/android.json")).expect("valid JSON");
    assert_eq!(capability["platforms"], serde_json::json!(["android"]));
    assert_eq!(
        capability["permissions"],
        serde_json::json!(["process:allow-exit"])
    );
}

#[test]
fn android_registers_the_process_plugin() {
    let lib = read("src/lib.rs");
    assert!(lib.contains(
        "#[cfg(target_os = \"android\")]\n    let builder = builder.plugin(tauri_plugin_process::init());"
    ));
}
