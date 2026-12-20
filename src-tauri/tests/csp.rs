//! The CSP must not depend on whether `index.html` holds an inline `<style>`.
//!
//! Tauri adds a nonce and hashes to `style-src` as soon as it finds one, and browsers then ignore
//! `'unsafe-inline'`, which blocks every component style Angular inserts at runtime.

use serde_json::Value;

fn config() -> Value {
    let raw = std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/tauri.conf.json"))
        .expect("tauri.conf.json is readable");
    serde_json::from_str(&raw).expect("tauri.conf.json is valid JSON")
}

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
#[test]
fn frame_src_allows_only_blob() {
    let config = config();
    let csp = &config["app"]["security"]["csp"];
    assert_eq!(csp["frame-src"], "blob:");
    assert_eq!(
        csp["script-src"], "'self'",
        "the reader adds no script source"
    );
}

/// ADR 0013: PDF.js loads its CMaps and standard fonts from the app itself; its worker and the
/// decoder fallbacks are files of the app too, so no script source is added.
#[test]
fn connect_src_allows_the_app_itself_for_pdfjs() {
    let config = config();
    let csp = &config["app"]["security"]["csp"];
    assert_eq!(csp["connect-src"], "'self' ipc: http://ipc.localhost");
    assert_eq!(
        csp["script-src"], "'self'",
        "PDF.js adds no script source, no 'wasm-unsafe-eval'"
    );
}

/// The CSP widened by `frame-src blob:` (#485) and `connect-src 'self'` (#832) only, and narrowed
/// by `form-action 'none'` (`default-src` does not cover forms): every other directive is as before.
#[test]
fn csp_directives_are_unchanged_besides_frame_src_and_connect_src() {
    let config = config();
    let csp = config["app"]["security"]["csp"]
        .as_object()
        .expect("the CSP is an object of directives");
    let expected = serde_json::json!({
        "default-src": "'self'",
        "script-src": "'self'",
        "style-src": "'self' 'unsafe-inline'",
        "img-src": "'self' asset: http://asset.localhost https: data: blob:",
        "font-src": "'self' data:",
        "frame-src": "blob:",
        "connect-src": "'self' ipc: http://ipc.localhost",
        "form-action": "'none'"
    });
    assert_eq!(&serde_json::Value::Object(csp.clone()), &expected);
}
