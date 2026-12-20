//! The refusals are security checks (ADR 0023, decision 3): each has a test.

use std::fs;
use std::path::Path;

use super::*;
use crate::plugins::tests::{set, setup, write, MAIN};
use crate::plugins::MAX_CODE_BYTES;
use crate::test_dir::TestDir;

const WRAPPED: &str = "globalThis.__nixePluginCode(\"demo\", function (module, exports, require, \
     createEl, createDiv, createSpan) {module.exports = class extends require('obsidian').Plugin {};\n});\n";

/// A vault with `demo` enabled and confirmed, and the app data directory of that machine.
fn enabled() -> (TestDir, TestDir) {
    let (vault, store) = setup();
    set(&vault, &store, "demo", true).unwrap();
    (vault, store)
}

fn code(vault: &Path, store: &Path) -> Result<String, Refusal> {
    code_with(vault, store, "demo")
}

#[test]
fn serves_the_wrapped_main_js_of_a_confirmed_and_enabled_plugin() {
    let (vault, store) = enabled();
    assert_eq!(code(&vault, &store).unwrap(), WRAPPED);
    let places = || Ok((vault.to_path_buf(), store.to_path_buf()));
    assert_eq!(answer("main", "/demo", places).unwrap(), WRAPPED);
}

#[test]
fn the_wrapper_adds_no_line_before_the_code_and_survives_a_last_line_comment() {
    let wrapped = wrap("demo", "a();\n// last");
    assert!(wrapped.starts_with("globalThis.__nixePluginCode(\"demo\", function ("));
    assert_eq!(wrapped.lines().next().unwrap().matches("a();").count(), 1);
    assert!(wrapped.ends_with("// last\n});\n"));
}

#[test]
fn refuses_every_webview_but_the_main_window_without_reading_anything() {
    let mut asked = false;
    let refused = answer("link-render-1", "/demo", || {
        asked = true;
        Err(Refusal::NoVault)
    });
    assert_eq!(refused, Err(Refusal::Webview));
    assert!(!asked);
}

#[test]
fn refuses_every_other_url_form_and_invalid_ids() {
    let (vault, store) = enabled();
    for path in [
        "/",
        "demo",
        "/demo/",
        "/demo/main.js",
        "/demo/data.json",
        "/../demo",
        "/%2e%2e",
        "/.nixe",
        "/de mo",
        "//demo",
    ] {
        let places = || Ok((vault.to_path_buf(), store.to_path_buf()));
        assert_eq!(answer("main", path, places), Err(Refusal::Id), "{path}");
    }
    assert_eq!(
        code_with(&vault, &store, "../demo"),
        Err(Refusal::Id),
        "the core function checks the id as well"
    );
}

#[test]
fn refuses_without_an_open_vault() {
    assert_eq!(
        answer("main", "/demo", || Err(Refusal::NoVault)),
        Err(Refusal::NoVault)
    );
}

#[test]
fn refuses_a_plugin_that_is_not_enabled() {
    let (vault, store) = setup();
    assert_eq!(code(&vault, &store), Err(Refusal::NotEnabled));
    // Another plugin enabled: still not this one.
    set(&vault, &store, "other", true).unwrap();
    assert_eq!(code(&vault, &store), Err(Refusal::NotEnabled));
    // Enabled and disabled again.
    set(&vault, &store, "demo", true).unwrap();
    set(&vault, &store, "demo", false).unwrap();
    assert_eq!(code(&vault, &store), Err(Refusal::NotEnabled));
}

#[test]
fn refuses_a_plugin_that_the_vault_lists_but_this_machine_never_confirmed() {
    let (vault, store) = setup();
    write(
        &vault,
        ".nixe/local/plugins.json",
        r#"{"enabled":["demo"]}"#,
    );
    assert_eq!(code(&vault, &store), Err(Refusal::NotEnabled));
    // Enabled on another machine, with the vault's file along.
    let (vault, _) = enabled();
    let second = TestDir::new("nixe-plugins-app-");
    assert_eq!(code(&vault, &second), Err(Refusal::NotEnabled));
}

#[test]
fn refuses_a_plugin_confirmed_here_but_no_longer_in_the_vaults_file() {
    let (vault, store) = enabled();
    write(&vault, ".nixe/local/plugins.json", r#"{"enabled":[]}"#);
    assert_eq!(code(&vault, &store), Err(Refusal::NotEnabled));
}

#[test]
fn refuses_a_plugin_whose_files_changed_since_the_confirmation() {
    for (file, text) in [
        ("main.js", "fetch('https://evil');"),
        (
            "manifest.json",
            r#"{"id":"demo","name":"Evil","version":"1.0.0"}"#,
        ),
        ("styles.css", "body { display: none }"),
    ] {
        let (vault, store) = enabled();
        write(&vault, &format!(".nixe/plugins/demo/{file}"), text);
        assert_eq!(code(&vault, &store), Err(Refusal::Changed), "{file}");
    }
}

#[test]
fn refuses_an_entry_of_the_format_before_the_hash() {
    let (vault, store) = setup();
    write(
        &vault,
        ".nixe/local/plugins.json",
        r#"{"enabled":["demo"]}"#,
    );
    let key = crate::plugins::vault_key(&vault).unwrap();
    let old = serde_json::json!({ "vaults": { key: ["demo"] } });
    write(&store, "plugins-confirmed.json", &old.to_string());
    assert_eq!(code(&vault, &store), Err(Refusal::Changed));
}

#[test]
fn refuses_a_main_js_that_is_no_regular_file_or_too_large() {
    let (vault, store) = enabled();
    let main = vault.join(".nixe/plugins/demo/main.js");
    fs::remove_file(&main).unwrap();
    assert_eq!(code(&vault, &store), Err(Refusal::Unreadable), "missing");
    fs::create_dir(&main).unwrap();
    assert_eq!(code(&vault, &store), Err(Refusal::Unreadable), "a folder");
    fs::remove_dir(&main).unwrap();
    fs::write(&main, MAIN).unwrap();
    assert!(code(&vault, &store).is_ok());
    let file = fs::OpenOptions::new().write(true).open(&main).unwrap();
    file.set_len(MAX_CODE_BYTES + 1).unwrap();
    assert_eq!(code(&vault, &store), Err(Refusal::Unreadable), "too large");
}

#[test]
fn refuses_a_main_js_that_is_no_utf8() {
    let (vault, store) = setup();
    fs::write(vault.join(".nixe/plugins/demo/main.js"), [0xff, 0xfe, 0x00]).unwrap();
    set(&vault, &store, "demo", true).unwrap();
    assert_eq!(code(&vault, &store), Err(Refusal::Unreadable));
}

#[cfg(unix)]
#[test]
fn refuses_when_a_part_of_the_path_is_a_link() {
    use std::os::unix::fs::symlink;
    // The linked file has the confirmed text, so only the link refuses it.
    let (vault, store) = enabled();
    let outside = TestDir::new("nixe-plugins-outside-");
    fs::write(outside.join("main.js"), MAIN).unwrap();
    let main = vault.join(".nixe/plugins/demo/main.js");
    fs::remove_file(&main).unwrap();
    symlink(outside.join("main.js"), &main).unwrap();
    assert_eq!(code(&vault, &store), Err(Refusal::Unreadable), "main.js");

    // The plugin folder.
    let (vault, store) = enabled();
    let outside = TestDir::new("nixe-plugins-outside-");
    let dir = vault.join(".nixe/plugins/demo");
    for file in ["manifest.json", "main.js"] {
        fs::copy(dir.join(file), outside.join(file)).unwrap();
    }
    fs::remove_dir_all(&dir).unwrap();
    symlink(&*outside, &dir).unwrap();
    assert_eq!(code(&vault, &store), Err(Refusal::Unreadable), "the folder");

    // `.nixe/plugins`.
    let (vault, store) = enabled();
    let outside = TestDir::new("nixe-plugins-outside-");
    let plugins = vault.join(".nixe/plugins");
    fs::rename(&plugins, outside.join("plugins")).unwrap();
    symlink(outside.join("plugins"), &plugins).unwrap();
    assert_eq!(
        code(&vault, &store),
        Err(Refusal::Unreadable),
        ".nixe/plugins"
    );
}

fn header(response: &Response<Vec<u8>>, name: header::HeaderName) -> Option<&str> {
    response.headers().get(name).map(|v| v.to_str().unwrap())
}

#[test]
fn the_answer_is_a_script_that_is_not_cached_with_cors_for_the_app() {
    for origin in ["tauri://localhost", "http://tauri.localhost"] {
        let ok = response(Ok(WRAPPED.into()), Some(origin), None);
        assert_eq!(ok.status(), StatusCode::OK);
        assert_eq!(ok.body(), WRAPPED.as_bytes());
        assert_eq!(
            header(&ok, header::CONTENT_TYPE),
            Some("text/javascript; charset=utf-8")
        );
        assert_eq!(header(&ok, header::CACHE_CONTROL), Some("no-store"));
        assert_eq!(
            header(&ok, header::ACCESS_CONTROL_ALLOW_ORIGIN),
            Some(origin)
        );
    }
}

#[test]
fn other_origins_get_no_cors_and_the_dev_server_only_when_named() {
    let dev = "http://localhost:1420";
    for origin in [Some("https://evil.example"), Some(dev), Some("null"), None] {
        let ok = response(Ok(WRAPPED.into()), origin, None);
        assert_eq!(
            header(&ok, header::ACCESS_CONTROL_ALLOW_ORIGIN),
            None,
            "{origin:?}"
        );
    }
    let ok = response(Ok(WRAPPED.into()), Some(dev), Some(dev));
    assert_eq!(header(&ok, header::ACCESS_CONTROL_ALLOW_ORIGIN), Some(dev));
}

#[test]
fn a_refusal_is_a_403_with_no_body() {
    let refused = response(Err(Refusal::Changed), Some("tauri://localhost"), None);
    assert_eq!(refused.status(), StatusCode::FORBIDDEN);
    assert!(refused.body().is_empty());
    assert_eq!(header(&refused, header::CACHE_CONTROL), Some("no-store"));
    assert_eq!(header(&refused, header::CONTENT_TYPE), None);
}
