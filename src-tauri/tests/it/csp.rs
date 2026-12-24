//! The CSP must not depend on whether `index.html` holds an inline `<style>`.
//!
//! Tauri adds a nonce and hashes to `style-src` as soon as it finds one, and browsers then ignore
//! `'unsafe-inline'`, which blocks every component style Angular inserts at runtime.

use serde_json::Value;

fn json(name: &str) -> Value {
    let path = format!("{}/{name}", env!("CARGO_MANIFEST_DIR"));
    let raw = std::fs::read_to_string(&path).unwrap_or_else(|e| panic!("{path}: {e}"));
    serde_json::from_str(&raw).unwrap_or_else(|e| panic!("{path}: {e}"))
}

fn config() -> Value {
    json("tauri.conf.json")
}

/// The JSON merge patch (RFC 7396) with which Tauri applies `tauri.<platform>.conf.json`.
fn merge(target: &mut Value, patch: &Value) {
    let Value::Object(patch) = patch else {
        *target = patch.clone();
        return;
    };
    if !target.is_object() {
        *target = Value::Object(serde_json::Map::new());
    }
    let target = target.as_object_mut().unwrap();
    for (key, value) in patch {
        if value.is_null() {
            target.remove(key);
        } else {
            merge(target.entry(key.clone()).or_insert(Value::Null), value);
        }
    }
}

/// The CSP of a phone: `tauri.conf.json` with `tauri.<platform>.conf.json` applied.
fn phone_csp(platform: &str) -> Value {
    let mut config = config();
    merge(&mut config, &json(&format!("tauri.{platform}.conf.json")));
    config["app"]["security"]["csp"].clone()
}

/// ADR 0023: the source of the `nixe-plugin` protocol in both forms Tauri serves it in, and nothing
/// else (no `'unsafe-eval'`, `'unsafe-inline'`, `blob:` or `asset:`).
const DESKTOP_SCRIPT_SRC: &str = "'self' nixe-plugin: http://nixe-plugin.localhost";

#[test]
fn style_src_is_not_rewritten_by_tauri() {
    let config = config();
    let disabled = &config["app"]["security"]["dangerousDisableAssetCspModification"];
    assert_eq!(
        disabled,
        &serde_json::json!(["style-src"]),
        "only style-src is excluded from the automatic nonce and hashes"
    );
}

#[test]
fn script_src_keeps_the_automatic_hashes() {
    let config = config();
    let disabled = config["app"]["security"]["dangerousDisableAssetCspModification"]
        .as_array()
        .expect("an array of directives");
    assert!(!disabled.iter().any(|d| d == "script-src"));
}

/// ADR 0009: the EPUB reader renders a book in a sandboxed `blob:` iframe; no other frame source.
/// ADR 0013: PDF.js adds no script source either, no `'wasm-unsafe-eval'`.
#[test]
fn frame_src_allows_only_blob() {
    let config = config();
    let csp = &config["app"]["security"]["csp"];
    assert_eq!(csp["frame-src"], "blob:");
}

/// ADR 0013: PDF.js loads its CMaps and standard fonts from the app itself.
#[test]
fn connect_src_allows_the_app_itself_for_pdfjs() {
    let config = config();
    let csp = &config["app"]["security"]["csp"];
    assert_eq!(csp["connect-src"], "'self' ipc: http://ipc.localhost");
}

/// ADR 0023: the desktop admits the plugin protocol, and no other script source.
#[test]
fn script_src_on_the_desktop_admits_the_plugin_protocol_only() {
    let config = config();
    let script_src = config["app"]["security"]["csp"]["script-src"]
        .as_str()
        .expect("script-src is a string");
    assert_eq!(script_src, DESKTOP_SCRIPT_SRC);
    for refused in [
        "'unsafe-eval'",
        "'unsafe-inline'",
        "blob:",
        "asset:",
        "data:",
        "https:",
    ] {
        assert!(!script_src.contains(refused), "{refused}");
    }
}

/// ADR 0023, decision 5: the phones run no plugin, so their `script-src` stays `'self'` and every
/// other directive is the desktop's.
#[test]
fn script_src_on_ios_and_android_stays_self() {
    let mut desktop = config()["app"]["security"]["csp"].clone();
    desktop["script-src"] = "'self'".into();
    for platform in ["ios", "android"] {
        assert_eq!(phone_csp(platform), desktop, "{platform}");
    }
}

/// ADR 0023, decision 5: the protocol module is compiled for the desktop only, so iOS and Android
/// cannot register it.
#[test]
fn the_plugin_protocol_is_desktop_only() {
    let plugins = std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/src/plugins.rs"))
        .expect("plugins.rs is readable");
    assert!(plugins.contains("#[cfg(desktop)]\npub(crate) mod code;"));
    let lib = std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/src/lib.rs"))
        .expect("lib.rs is readable");
    assert_eq!(lib.matches("plugins::code::SCHEME").count(), 1);
}

/// The CSP widened by `frame-src blob:` (#485), `connect-src 'self'` (#832) and the plugin protocol
/// in `script-src` (ADR 0023) only, and narrowed by `form-action 'none'` (`default-src` does not
/// cover forms): every other directive is as before.
#[test]
fn csp_directives_are_unchanged_besides_frame_src_connect_src_and_script_src() {
    let config = config();
    let csp = config["app"]["security"]["csp"]
        .as_object()
        .expect("the CSP is an object of directives");
    let expected = serde_json::json!({
        "default-src": "'self'",
        "script-src": DESKTOP_SCRIPT_SRC,
        "style-src": "'self' 'unsafe-inline'",
        "img-src": "'self' asset: http://asset.localhost https: data: blob:",
        "font-src": "'self' data:",
        "frame-src": "blob:",
        "connect-src": "'self' ipc: http://ipc.localhost",
        "form-action": "'none'"
    });
    assert_eq!(&serde_json::Value::Object(csp.clone()), &expected);
}
