//! The steps of the render window on Windows (`links::render`), through [`ask`]: the DOM with
//! the DevTools protocol of WebView2, the PDF with the silent print of `pdf_print`. There is no
//! screenshot yet. A download is cancelled, and [`check_loaded`] tells a failed load from a page.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;

use tauri::{AppHandle, WebviewWindow, WebviewWindowBuilder, Wry};

use super::{ask, devtools, platform, printed_pdf, Format, RenderError};

type Builder<'a> = WebviewWindowBuilder<'a, Wry, AppHandle>;

const OUTER_HTML: &str =
    r#"{"expression":"document.documentElement.outerHTML","returnByValue":true}"#;

/// Cancels every download of the render window, so it never writes a file (WebView2 would save
/// it to the Downloads folder). The flag tells whether one was asked for.
pub fn cancel_downloads(builder: Builder<'_>) -> (Builder<'_>, Arc<AtomicBool>) {
    let cancelled = Arc::new(AtomicBool::new(false));
    let flag = cancelled.clone();
    let builder = builder.on_download(move |_, _| {
        flag.store(true, Ordering::Relaxed);
        false
    });
    (builder, cancelled)
}

/// An error that names `url` when the window does not hold its page. Blocks, as [`capture`].
pub fn check_loaded(
    window: &WebviewWindow,
    url: &str,
    cancelled: &AtomicBool,
) -> Result<(), RenderError> {
    let answer = ask(window, |webview, reply| {
        platform::call_devtools(webview, "Page.getFrameTree", "{}", reply)
    });
    answer
        .and_then(|answer| devtools::loaded(&answer, cancelled.load(Ordering::Relaxed)))
        .map_err(|e| RenderError::Failed(format!("{url}: {e}")))
}

/// The HTML of the page as it stands now, after its scripts ran. Blocks, as [`capture`].
pub fn capture_dom(window: &tauri::WebviewWindow) -> Result<String, RenderError> {
    let answer = ask(window, |webview, reply| {
        platform::call_devtools(webview, "Runtime.evaluate", OUTER_HTML, reply)
    })?;
    devtools::html(&answer)
}

/// One format of the loaded page. Blocks, so it must not run on the main thread.
pub fn capture(window: &tauri::WebviewWindow, format: Format) -> Result<Vec<u8>, RenderError> {
    match format {
        Format::Screenshot => Err(RenderError::Failed(format!(
            "{} is not available on this platform yet",
            format.name()
        ))),
        Format::Pdf => printed_pdf(window),
    }
}
