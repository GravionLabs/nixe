//! The steps of the render window on Windows (`links::render`), through [`ask`]: the DOM with
//! the DevTools protocol of WebView2, the PDF with the silent print of `pdf_print`. There is no
//! screenshot yet.

use super::{ask, devtools, platform, printed_pdf, Format, RenderError};

const OUTER_HTML: &str =
    r#"{"expression":"document.documentElement.outerHTML","returnByValue":true}"#;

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
