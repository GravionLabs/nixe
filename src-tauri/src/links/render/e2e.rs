//! The render from the command line of a debug build, for the end-to-end check of the screenshot,
//! the PDF and the DOM in a real web view (`scripts/link-archive-e2e.mjs`). A release build does
//! not have it.

use std::ffi::OsString;
use std::path::{Path, PathBuf};

use tauri::AppHandle;

use super::{AppRenderer, Format, Renderer};

/// The page to render and the folder for the files.
pub const URL_ENV: &str = "NIXE_RENDER_E2E";
pub const OUT_ENV: &str = "NIXE_RENDER_E2E_OUT";
/// Two renders in one process, as the queue does them: the first must not disturb the second.
const FILES: [&str; 2] = ["page", "page-2"];
/// The screenshot first: the PDF must not see what it did to the web view. Not on Linux, where
/// WebKitGTK makes no snapshot of the hidden window under Xvfb, nor on Windows, which has no
/// screenshot yet.
pub const FORMATS: &[Format] = if cfg!(target_os = "macos") {
    &[Format::Screenshot, Format::Pdf]
} else {
    &[Format::Pdf]
};

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Request {
    pub url: String,
    pub out: PathBuf,
}

impl Request {
    /// `None` unless both variables are set.
    pub fn new(url: Option<OsString>, out: Option<OsString>) -> Option<Request> {
        let url = url?.into_string().ok().filter(|u| !u.is_empty())?;
        let out = out.filter(|o| !o.is_empty())?.into();
        Some(Request { url, out })
    }

    pub fn from_env() -> Option<Request> {
        Request::new(std::env::var_os(URL_ENV), std::env::var_os(OUT_ENV))
    }
}

/// Writes the [`FORMATS`] and the DOM (`<name>.html`) of each render into the folder; an error is
/// the first thing that failed.
pub fn write(renderer: &dyn Renderer, url: &str, out: &Path) -> Result<(), String> {
    std::fs::create_dir_all(out).map_err(|e| e.to_string())?;
    for name in FILES {
        let rendered = renderer.render(url, FORMATS, true);
        for (format, result) in rendered.files {
            let bytes = result.map_err(|e| format!("{}: {e}", format.name()))?;
            let file = out.join(format!("{name}.{}", format.extension()));
            std::fs::write(file, bytes).map_err(|e| e.to_string())?;
        }
        let dom = rendered.dom.ok_or("DOM: not asked for")?;
        let html = dom.map_err(|e| format!("DOM: {e}"))?;
        std::fs::write(out.join(format!("{name}.html")), html).map_err(|e| e.to_string())?;
    }
    Ok(())
}

/// Renders on a thread of its own (the render blocks) and ends the app with the result.
pub fn start(app: &AppHandle, request: Request) {
    let app = app.clone();
    std::thread::spawn(move || {
        let renderer = AppRenderer::new(app.clone());
        let code = match write(&renderer, &request.url, &request.out) {
            Ok(()) => 0,
            Err(e) => {
                eprintln!("nixe: render failed: {e}");
                1
            }
        };
        app.exit(code);
    });
}
