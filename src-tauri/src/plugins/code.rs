//! The `nixe-plugin` protocol (ADR 0023): serves the `main.js` of a plugin that is enabled and
//! confirmed on this machine, wrapped as a script, to the main window. `script-src` of the CSP
//! admits this source and nothing else, so every refusal here is a security check.
//!
//! The one URL form is `nixe-plugin://localhost/<id>` (on Windows `http://nixe-plugin.localhost/<id>`).

use std::path::{Path, PathBuf};

use tauri::http::{header, HeaderValue, Request, Response, StatusCode};
use tauri::{Manager, Runtime, UriSchemeContext, UriSchemeResponder};

use super::{confirmed_here, plugin_dir, read_confirmed, read_folder, valid_id, vault_key};
use crate::AppState;

/// The name of the protocol.
pub(crate) const SCHEME: &str = "nixe-plugin";
/// The only webview that may read plugin code.
const MAIN_WEBVIEW: &str = "main";
/// The function of the host the wrapped code hands its CommonJS function to, with the plugin id.
/// `plugin-code-loader.ts` defines it under the same name.
pub(crate) const HANDOVER: &str = "__nixePluginCode";
/// The origins of the app (macOS and Linux, Windows): only they get `Access-Control-Allow-Origin`.
const APP_ORIGINS: [&str; 2] = ["tauri://localhost", "http://tauri.localhost"];

/// Why the protocol answered no code.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Refusal {
    /// The request came from another webview than the main window.
    Webview,
    /// The URL names no valid plugin id.
    Id,
    /// No vault is open.
    NoVault,
    /// The plugin is not enabled and confirmed on this machine.
    NotEnabled,
    /// The files of the plugin are not the ones the user confirmed.
    Changed,
    /// A part of the path is a link, a file is no regular file, too large, or `main.js` is no UTF-8.
    Unreadable,
}

/// The plugin id of the URI path `path` (`/<id>`); `None` for any other form.
fn id_of(path: &str) -> Option<&str> {
    let id = path.strip_prefix('/')?;
    valid_id(id).then_some(id)
}

/// The parameters of the CommonJS shim, as the host passes them.
const SHIM: &str = "module, exports, require, createEl, createDiv, createSpan";

/// `main` as the body of a function with the parameters of the shim, handed with `id` to the host.
/// The code starts on the first line, so line numbers in errors are those of `main.js`; the closing
/// part starts on a line of its own, so a last line comment does not swallow it.
pub(crate) fn wrap(id: &str, main: &str) -> String {
    // A valid id needs no escaping in a JSON string, but the quoting stays correct for any.
    let id = serde_json::to_string(id).unwrap_or_default();
    format!("globalThis.{HANDOVER}({id}, function ({SHIM}) {{{main}\n}});\n")
}

/// The wrapped `main.js` of the plugin `id` of `vault`, when it is enabled there and confirmed in
/// `store` (the app data directory) for the very bytes that are answered.
pub(crate) fn code_with(vault: &Path, store: &Path, id: &str) -> Result<String, Refusal> {
    if !valid_id(id) {
        return Err(Refusal::Id);
    }
    let key = vault_key(vault).map_err(|_| Refusal::NoVault)?;
    let confirmed = read_confirmed(store).map_err(|_| Refusal::NotEnabled)?;
    let here = confirmed_here(vault, &key, &confirmed);
    let Some(sha256) = here.get(id) else {
        return Err(Refusal::NotEnabled);
    };
    let dir = plugin_dir(vault, id).map_err(|_| Refusal::Unreadable)?;
    let read = read_folder(&dir).map_err(|_| Refusal::Unreadable)?;
    // The hash is of the bytes read above, the same that are answered: no change gets in between.
    if !read.sha256.eq_ignore_ascii_case(sha256) {
        return Err(Refusal::Changed);
    }
    let main = String::from_utf8(read.main).map_err(|_| Refusal::Unreadable)?;
    Ok(wrap(id, &main))
}

/// `Access-Control-Allow-Origin` for `origin` when it is the app's; `dev` is the origin of the dev
/// server in a debug build.
fn allowed_origin<'a>(origin: Option<&'a str>, dev: Option<&str>) -> Option<&'a str> {
    origin.filter(|o| APP_ORIGINS.contains(o) || dev == Some(*o))
}

/// The answer: the code with no caching and, for the app's origin, the CORS header, so errors of a
/// plugin show with their message; a refusal is a 403 with no body.
pub(crate) fn response(
    code: Result<String, Refusal>,
    origin: Option<&str>,
    dev: Option<&str>,
) -> Response<Vec<u8>> {
    let mut response = match code {
        Ok(code) => {
            let mut response = Response::new(code.into_bytes());
            response.headers_mut().insert(
                header::CONTENT_TYPE,
                HeaderValue::from_static("text/javascript; charset=utf-8"),
            );
            response
        }
        Err(_) => {
            let mut response = Response::new(Vec::new());
            *response.status_mut() = StatusCode::FORBIDDEN;
            response
        }
    };
    let headers = response.headers_mut();
    headers.insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    headers.insert(header::VARY, HeaderValue::from_static("Origin"));
    if let Some(value) = allowed_origin(origin, dev).and_then(|o| HeaderValue::from_str(o).ok()) {
        headers.insert(header::ACCESS_CONTROL_ALLOW_ORIGIN, value);
    }
    response
}

/// The code the webview `label` asks for with the URI path `path`; `places` gives the open vault and
/// the app data directory, and is asked only for a request of the main window.
pub(crate) fn answer(
    label: &str,
    path: &str,
    places: impl FnOnce() -> Result<(PathBuf, PathBuf), Refusal>,
) -> Result<String, Refusal> {
    if label != MAIN_WEBVIEW {
        return Err(Refusal::Webview);
    }
    let id = id_of(path).ok_or(Refusal::Id)?;
    let (vault, store) = places()?;
    code_with(&vault, &store, id)
}

/// The open vault and the app data directory.
fn places<R: Runtime>(app: &tauri::AppHandle<R>) -> Result<(PathBuf, PathBuf), Refusal> {
    let vault = crate::commands::files::vault_root_of(&app.state::<AppState>())
        .map_err(|_| Refusal::NoVault)?;
    let store = app.path().app_data_dir().map_err(|_| Refusal::NotEnabled)?;
    Ok((vault, store))
}

/// The handler of the `nixe-plugin` protocol.
pub(crate) fn handle<R: Runtime>(
    context: UriSchemeContext<'_, R>,
    request: Request<Vec<u8>>,
    responder: UriSchemeResponder,
) {
    let app = context.app_handle().clone();
    let label = context.webview_label().to_owned();
    tauri::async_runtime::spawn_blocking(move || {
        let path = request.uri().path();
        let code = answer(&label, path, || places(&app));
        if let Err(refusal) = &code {
            log::warn!("plugin code refused for {path} from {label}: {refusal:?}");
        }
        let origin = request
            .headers()
            .get(header::ORIGIN)
            .and_then(|o| o.to_str().ok());
        let dev = dev_origin(&app);
        responder.respond(response(code, origin, dev.as_deref()));
    });
}

/// The origin of the dev server, only in a debug build.
fn dev_origin<R: Runtime>(app: &tauri::AppHandle<R>) -> Option<String> {
    if !cfg!(debug_assertions) {
        return None;
    }
    app.config()
        .build
        .dev_url
        .as_ref()
        .map(|url| url.origin().ascii_serialization())
}

#[cfg(test)]
mod tests;
