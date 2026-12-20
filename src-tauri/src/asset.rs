//! The asset protocol (`asset:`, on Windows `http://asset.localhost`): the images of notes. It
//! takes the place of the one of Tauri, whose scope canonicalizes a path before it matches it (that
//! signs in to the server of a network path) and cannot leave hidden files out. What it serves is
//! what the grants make readable, see [`crate::access`].

use std::path::Path;

use percent_encoding::percent_decode_str;
use tauri::http::{header, Request, Response, StatusCode};
use tauri::utils::mime_type::MimeType;
use tauri::{Manager, Runtime, UriSchemeContext, UriSchemeResponder};

use crate::access::Access;

/// The bytes and the type of the file the URI path `uri` names (percent-encoded, after the leading
/// `/`); `None` when the webview may not read it or it is no file.
fn load(access: &Access, uri: &str) -> Option<(Vec<u8>, String)> {
    let path = percent_decode_str(uri.strip_prefix('/').unwrap_or(uri))
        .decode_utf8()
        .ok()?;
    let real = access.readable(Path::new(path.as_ref())).ok()?;
    if !real.is_file() {
        return None;
    }
    let bytes = std::fs::read(&real).ok()?;
    let mime = MimeType::parse(&bytes, &real.to_string_lossy());
    Some((bytes, mime))
}

fn response(found: Option<(Vec<u8>, String)>) -> Response<Vec<u8>> {
    let Some((bytes, mime)) = found else {
        let mut response = Response::new(Vec::new());
        *response.status_mut() = StatusCode::FORBIDDEN;
        return response;
    };
    let mut response = Response::new(bytes);
    if let Ok(mime) = header::HeaderValue::from_str(&mime) {
        response.headers_mut().insert(header::CONTENT_TYPE, mime);
    }
    response
}

/// The handler of the `asset` protocol.
pub(crate) fn handle<R: Runtime>(
    context: UriSchemeContext<'_, R>,
    request: Request<Vec<u8>>,
    responder: UriSchemeResponder,
) {
    let app = context.app_handle().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let found = load(&app.state::<Access>(), request.uri().path());
        responder.respond(response(found));
    });
}

#[cfg(test)]
mod tests;
