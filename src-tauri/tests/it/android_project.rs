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

/// Gradle never signs (#1606): the release workflow signs the unsigned APK in a step that runs no
/// dependency code, so the Gradle script has no signing config and reads no key from the environment.
#[test]
fn gradle_never_signs_the_release_build() {
    let script = read("gen/android/app/build.gradle.kts");
    for forbidden in ["signingConfig", "storeFile", "ANDROID_KEY", "System.getenv"] {
        assert!(!script.contains(forbidden), "{forbidden}");
    }
}

/// The wrapper runs only the Gradle distribution with this checksum (#1606).
#[test]
fn the_gradle_distribution_is_pinned_by_its_checksum() {
    let properties = read("gen/android/gradle/wrapper/gradle-wrapper.properties");
    let checksum = properties
        .lines()
        .find_map(|line| line.strip_prefix("distributionSha256Sum="))
        .expect("distributionSha256Sum");
    assert_eq!(checksum.len(), 64, "{checksum}");
    assert!(
        checksum.bytes().all(|b| b.is_ascii_hexdigit()),
        "{checksum}"
    );
}

/// The Tauri CLI writes the version code from the app version (1.36.0 is 1036000), so a later
/// release has a higher one. A fixed `versionCode` in the config would stop that.
#[test]
fn the_version_code_follows_the_app_version() {
    assert!(config()["bundle"]["android"].get("versionCode").is_none());
    assert_eq!(
        gradle("versionCode"),
        r#"tauriProperties.getProperty("tauri.android.versionCode", "1").toInt()"#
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

/// A Kotlin file of the app's package.
fn kotlin(name: &str) -> String {
    read(&format!(
        "gen/android/app/src/main/java/dev/nixe/app/{name}.kt"
    ))
}

/// The token store (#1489, ADR 0022) is own code in the generated project: a regeneration must
/// keep it, with its Keystore key and its place outside the backups. The plugin holds what needs
/// Android; `TokenStore` has none of it, so that the JVM unit tests run it (#1952).
#[test]
fn the_token_store_plugin_is_kept() {
    let plugin = kotlin("TokenStorePlugin");
    assert!(plugin.contains("\"AndroidKeyStore\""));
    assert!(plugin.contains("noBackupFilesDir"));
    assert!(plugin.contains("TokenStore(KeystoreKeys(), NoBackupFiles(activity))"));
    let store = kotlin("TokenStore");
    assert!(!store.contains("import android"));
    for source in [plugin, store] {
        assert!(!source.contains("getExternalFilesDir"));
    }
}

/// "Share → Nixe" (#1536): the filter stands outside the block that `tauri android init`
/// regenerates, and takes text and images only.
#[test]
fn the_activity_takes_shared_text_and_images() {
    let manifest = read("gen/android/app/src/main/AndroidManifest.xml");
    let generated = manifest
        .find("<!-- tauri-file-associations.")
        .expect("the generated block");
    let filter = manifest[..generated]
        .split("<intent-filter>")
        .find(|filter| filter.contains("android.intent.action.SEND\""))
        .expect("the share filter before the generated block");
    for needed in [
        r#"<action android:name="android.intent.action.SEND" />"#,
        r#"<action android:name="android.intent.action.SEND_MULTIPLE" />"#,
        r#"<category android:name="android.intent.category.DEFAULT" />"#,
        r#"<data android:mimeType="text/plain" />"#,
        r#"<data android:mimeType="image/*" />"#,
    ] {
        assert!(filter.contains(needed), "{needed}");
    }
    assert_eq!(filter.matches("<data ").count(), 2);
}

/// The value of `pub const <name>: <type> = <value>;` of the share queue of the core.
fn share_const(name: &str) -> String {
    let core = read("src/links/share.rs");
    let line = core
        .lines()
        .find(|line| line.contains(&format!("const {name}: ")))
        .unwrap_or_else(|| panic!("{name}"));
    let value = line.split_once(" = ").expect("a value").1;
    value.trim_end_matches(';').trim_matches('"').to_string()
}

/// The Kotlin writer and the reader of the core agree on the folder and the entries, and the
/// writer keeps its guards against what another app sends.
#[test]
fn the_share_target_writes_the_queue_of_the_core() {
    let target = kotlin("ShareTarget");
    for needed in [
        format!(r#"const val QUEUE_DIR = "{}""#, share_const("DIR")),
        "File(context.dataDir, QUEUE_DIR)".into(),
        // Only images of other apps, never a file path.
        r#"uri.scheme != "content""#.into(),
        "authority.startsWith(context.packageName)".into(),
        r#"startsWith("image/")"#.into(),
        // No more images than the cap of one share.
        "ShareQueue.accepted(uris)".into(),
    ] {
        assert!(target.contains(&needed), "{needed}");
    }
    let queue = kotlin("ShareQueue");
    for needed in [
        format!("const val VERSION = {}\n", share_const("KINDS_VERSION")),
        r#".put("kind", "image")"#.into(),
        r#".put("file", payload.name)"#.into(),
        r#".put("name", "#.into(),
        r#"entry.put("kind", "link").put("url", url)"#.into(),
        r#"entry.put("title", subject)"#.into(),
        r#"entry.put("kind", "text").put("text", text)"#.into(),
        r#"entry.put("subject", subject)"#.into(),
        r#".put("version", VERSION)"#.into(),
        r#""shared","#.into(),
        // No more than the caps.
        "MAX_IMAGE_BYTES = 50L * 1024 * 1024".into(),
        "MAX_QUEUE_BYTES = 500L * 1024 * 1024".into(),
    ] {
        assert!(queue.contains(&needed), "{needed}");
    }
    assert!(read("src/links/share.rs").contains("app_data_dir().ok().map(|data| data.join(DIR))"));
    let activity = read("gen/android/app/src/main/java/dev/nixe/app/MainActivity.kt");
    assert!(activity.contains("if (savedInstanceState == null) queueShare(intent)"));
    assert!(activity.contains("override fun onNewIntent(intent: Intent)"));
    assert!(activity.contains("ShareTarget.handle(this, shared)"));
    // A share that arrives while the app runs: `RunEvent::Resumed` does not tell of it there.
    assert!(read("src/links/share/clip.rs").contains("event: tauri::WindowEvent::Resumed,"));
    assert!(read("src/lib.rs").contains("clip::clip_on_resume(_app, &_event);"));
}

/// The body of the function `fun <name>(` of a Kotlin file at an indent of two: up to its `  }`.
fn kotlin_fun(source: &str, name: &str) -> String {
    let start = source
        .find(&format!("fun {name}("))
        .unwrap_or_else(|| panic!("fun {name}"));
    let end = start
        + source[start..]
            .find("\n  }\n")
            .unwrap_or_else(|| panic!("end of fun {name}"));
    source[start..end].to_string()
}

/// Many large images must not freeze the start of the app (#1629): `MainActivity` hands a share to
/// `ShareTarget.handle`, which only reads the intent and leaves the copy to its writer thread; when
/// that is done, the core reads the queue again through the JNI function of the same name.
#[test]
fn the_share_target_copies_off_the_main_thread() {
    let activity = read("gen/android/app/src/main/java/dev/nixe/app/MainActivity.kt");
    let on_create = kotlin_fun(&activity, "onCreate");
    assert!(on_create.contains("queueShare(intent)"), "{on_create}");
    assert!(kotlin_fun(&activity, "queueShare").contains("ShareTarget.handle(this, shared)"));

    let target = read("gen/android/app/src/main/java/dev/nixe/app/ShareTarget.kt");
    assert!(target.contains("Executors.newSingleThreadExecutor"));
    let handle = kotlin_fun(&target, "handle");
    assert!(
        handle.contains("writer.execute { write(app, share) }"),
        "{handle}"
    );
    // Nothing that reads a stream or writes a file runs on the caller's thread.
    for copying in [
        "queueImages(",
        "queueText(",
        "copy(",
        "queue(",
        "File(",
        "ShareQueue(",
    ] {
        assert!(!handle.contains(copying), "handle calls {copying}");
    }
    let write = kotlin_fun(&target, "write");
    for needed in [".write(share)", "shareQueued()"] {
        assert!(write.contains(needed), "{needed}");
    }
    assert!(kotlin_fun(&kotlin("ShareQueue"), "write").contains("queueImages(dir, share)"));

    assert!(target.starts_with("package dev.nixe.app\n"));
    assert!(target.contains("@JvmStatic private external fun shareQueued()"));
    let clip = read("src/links/share/clip.rs");
    // The JNI name of `shareQueued` in `object ShareTarget` of package `dev.nixe.app`.
    assert!(clip.contains("android_fn!(dev_nixe, app, ShareTarget, shareQueued, []);"));
    assert!(clip.contains("use super::share_queued as shareQueued;"));
    // The handle is there before the core reads the queue: from the first event of the run loop.
    assert!(clip.contains("APP.get_or_init(|| app.clone());"));
    assert!(read("src/lib.rs").contains("links::share::clip::clip_on_resume(_app, &_event);"));
}

/// The read grant of a shared URI belongs to the activity and ends when it is finished, e.g. by Back
/// right after sharing, while the writer may still copy (#1629). So each image is opened on the
/// main thread, in `handle`, and the writer only reads the open descriptors, which stay readable.
#[test]
fn the_share_target_opens_the_images_while_the_grant_holds() {
    let target = read("gen/android/app/src/main/java/dev/nixe/app/ShareTarget.kt");
    let handle = kotlin_fun(&target, "handle");
    assert!(
        handle.contains("open(context, streams(intent, multiple))"),
        "{handle}"
    );
    let open = kotlin_fun(&target, "open");
    assert!(
        open.contains("contentResolver.openAssetFileDescriptor(uri, \"r\")"),
        "{open}"
    );
    // The name is read under the grant as well; the writer gets no URI to resolve.
    assert!(open.contains("imageName(context, uri, mime)"), "{open}");
    let queue = kotlin("ShareQueue");
    assert!(queue.contains("class Images(val images: List<Opened>"));
    // The writer has nothing of Android, so it cannot resolve a URI.
    assert!(!queue.contains("import android"));

    for on_writer in ["queueImages", "copy"] {
        let body = kotlin_fun(&queue, on_writer);
        for resolving in ["contentResolver", "openInputStream", "Uri"] {
            assert!(!body.contains(resolving), "{on_writer} uses {resolving}");
        }
    }
    assert!(kotlin_fun(&queue, "copy").contains("file.createInputStream()"));
    assert!(
        target.contains("override fun createInputStream(): InputStream = file.createInputStream()")
    );
    // Every opened image is closed once the share is written, also when it failed.
    let write = kotlin_fun(&queue, "write");
    assert!(write.contains("} finally {\n      close(share)"), "{write}");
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

/// "Take photo" (#1538): wry asks the package manager for a camera app, which Android 11+ hides
/// without the query. A declared `CAMERA` permission would have to be granted before the capture.
#[test]
fn the_camera_is_visible_and_needs_no_permission() {
    let manifest = read("gen/android/app/src/main/AndroidManifest.xml");
    let queries = manifest
        .split_once("<queries>")
        .and_then(|(_, rest)| rest.split_once("</queries>"))
        .expect("the queries")
        .0;
    assert!(queries.contains(r#"<action android:name="android.media.action.IMAGE_CAPTURE" />"#));
    assert!(!manifest.contains("android.permission.CAMERA"));
}

/// Android copies nothing of Nixe (#1628): `allowBackup` and `fullBackupContent` cover Android 10
/// and 11; from Android 12 on only the extraction rules stop a device-to-device transfer.
#[test]
fn android_neither_backs_up_nor_transfers_the_app() {
    let manifest = read("gen/android/app/src/main/AndroidManifest.xml");
    for needed in [
        r#"android:allowBackup="false""#,
        r#"android:fullBackupContent="false""#,
        r#"android:dataExtractionRules="@xml/data_extraction_rules""#,
    ] {
        assert!(manifest.contains(needed), "{needed}");
    }
    let rules = read("gen/android/app/src/main/res/xml/data_extraction_rules.xml");
    assert!(!rules.contains("<include"));
    for section in ["cloud-backup", "device-transfer"] {
        let body = rules
            .split_once(&format!("<{section}>"))
            .and_then(|(_, rest)| rest.split_once(&format!("</{section}>")))
            .unwrap_or_else(|| panic!("{section}"))
            .0;
        for domain in [
            "root",
            "file",
            "database",
            "sharedpref",
            "external",
            "device_root",
            "device_file",
            "device_database",
            "device_sharedpref",
        ] {
            let exclude = format!(r#"<exclude domain="{domain}" path="." />"#);
            assert!(body.contains(&exclude), "{section}: {domain}");
        }
    }
}

/// The app is for phones and tablets: no entry in the launcher of Android TV (#1628).
#[test]
fn there_is_no_tv_launcher_entry() {
    let manifest = read("gen/android/app/src/main/AndroidManifest.xml");
    assert!(!manifest.to_lowercase().contains("leanback"));
}
