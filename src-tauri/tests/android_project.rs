//! What the generated Android project must keep, checked without an Android SDK (#1485): the
//! application id, the minimum SDK and the two places where the build needs more than
//! `tauri android init` writes.

use serde_json::Value;
use std::fs;
use std::path::PathBuf;

fn read(path: &str) -> String {
    let file = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join(path);
    fs::read_to_string(file).unwrap_or_else(|e| panic!("{path}: {e}"))
}

/// The value of the one `name = value` line of the app's Gradle script.
fn gradle(name: &str) -> String {
    let script = read("gen/android/app/build.gradle.kts");
    let prefix = format!("{name} = ");
    let values: Vec<&str> = script
        .lines()
        .filter_map(|line| line.trim().strip_prefix(&prefix))
        .collect();
    assert_eq!(values.len(), 1, "{name}: {values:?}");
    values[0].trim_matches('"').to_string()
}

fn config() -> Value {
    serde_json::from_str(&read("tauri.conf.json")).expect("tauri.conf.json")
}

#[test]
fn the_application_id_is_the_identifier_of_the_app() {
    assert_eq!(gradle("applicationId"), "dev.nixe.app");
    assert_eq!(config()["identifier"].as_str(), Some("dev.nixe.app"));
}

#[test]
fn the_minimum_sdk_is_android_10() {
    assert_eq!(gradle("minSdk"), "29");
    assert_eq!(
        config()["bundle"]["android"]["minSdkVersion"].as_u64(),
        Some(29)
    );
}

/// `tauri android init` writes the name of the pnpm that ran it, `pnpm-native` with pnpm 12.
#[test]
fn gradle_calls_pnpm_by_its_name() {
    let task = read("gen/android/buildSrc/src/main/java/dev/nixe/app/kotlin/BuildTask.kt");
    assert!(task.contains(r#"val executable = """pnpm""";"#));
}

/// Cargo reads the config from the working directory upwards, and Gradle's cargo runs in the root
/// of the repository: the file has to be there.
#[test]
fn every_android_target_has_the_ranlib_of_the_ndk() {
    let cargo = read("../.cargo/config.toml");
    for target in [
        "aarch64_linux_android",
        "armv7_linux_androideabi",
        "i686_linux_android",
        "x86_64_linux_android",
    ] {
        let line = format!(
            r#"RANLIB_{target} = {{ value = "src-tauri/gen/android/ndk-ranlib.sh", relative = true }}"#
        );
        assert!(cargo.lines().any(|l| l == line), "{target}");
    }
    read("gen/android/ndk-ranlib.sh");
}

/// WebView does not report the bottom system bar or the keyboard to the page (#1532):
/// `MainActivity` pads the parent of the WebView with them, and Android 10 needs `adjustResize` to
/// report the keyboard at all.
#[test]
fn the_webview_keeps_clear_of_the_system_bars_and_the_keyboard() {
    let activity = read("gen/android/app/src/main/java/dev/nixe/app/MainActivity.kt");
    for needed in [
        "setOnApplyWindowInsetsListener",
        "WindowInsetsCompat.Type.systemBars()",
        "WindowInsetsCompat.Type.displayCutout()",
        "WindowInsetsCompat.Type.ime()",
        "setPadding",
    ] {
        assert!(activity.contains(needed), "{needed}");
    }
    let manifest = read("gen/android/app/src/main/AndroidManifest.xml");
    assert!(manifest.contains(r#"android:windowSoftInputMode="adjustResize""#));
}

/// The token store (#1489, ADR 0022) is own code in the generated project: a regeneration must
/// keep it, with its Keystore key and its place outside the backups.
#[test]
fn the_token_store_plugin_is_kept() {
    let plugin = read("gen/android/app/src/main/java/dev/nixe/app/TokenStorePlugin.kt");
    assert!(plugin.contains("\"AndroidKeyStore\""));
    assert!(plugin.contains("noBackupFilesDir"));
    assert!(!plugin.contains("getExternalFilesDir"));
}

/// The system bar style (#1533): own code in the generated project, registered by Rust (a Tauri
/// mobile plugin needs no entry in `MainActivity` or the manifest), with one command for the webview.
#[test]
fn the_system_bars_plugin_is_kept_and_registered() {
    let plugin = read("gen/android/app/src/main/java/dev/nixe/app/SystemBarsPlugin.kt");
    for needed in [
        "@TauriPlugin",
        "isAppearanceLightStatusBars = !dark",
        "isAppearanceLightNavigationBars = !dark",
        "setBackgroundDrawable",
    ] {
        assert!(plugin.contains(needed), "{needed}");
    }
    assert_eq!(plugin.matches("@Command").count(), 1);
    assert!(plugin.contains("fun setStyle("));
    assert!(read("src/system_bars.rs")
        .contains(r#"register_android_plugin("dev.nixe.app", "SystemBarsPlugin")"#));
    assert!(read("src/lib.rs").contains(".plugin(system_bars::plugin());"));
}

/// The webview may call `setStyle` of the plugin and nothing else.
#[test]
fn the_webview_may_only_set_the_system_bar_style() {
    let capability: Value =
        serde_json::from_str(&read("capabilities/android-system-bars.json")).expect("valid JSON");
    assert_eq!(capability["platforms"], serde_json::json!(["android"]));
    assert_eq!(capability["windows"], serde_json::json!(["main"]));
    assert_eq!(
        capability["permissions"],
        serde_json::json!(["system-bars:allow-setStyle"])
    );
    assert!(read("build.rs").contains(r#"InlinedPlugin::new().commands(&["setStyle"])"#));
}

/// The window background shows behind the system bars (#1532): it is the app's background, so
/// that the start does not flash and the icons stay readable.
#[test]
fn the_window_background_is_the_background_of_the_app() {
    let colors = read("gen/android/app/src/main/res/values/colors.xml");
    assert!(colors.contains(r#"<color name="app_background_light">#FFFFFFFF</color>"#));
    assert!(colors.contains(r#"<color name="app_background_dark">#FF1B1B1F</color>"#));
    for (values, color) in [
        ("values", "app_background_light"),
        ("values-night", "app_background_dark"),
    ] {
        let theme = read(&format!("gen/android/app/src/main/res/{values}/themes.xml"));
        let item = format!(r#"<item name="android:windowBackground">@color/{color}</item>"#);
        assert!(theme.contains(&item), "{values}");
    }
}
