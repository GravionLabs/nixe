//! The steps of the render window on Windows (`links::render`), through [`ask`]: the DOM and the
//! screenshot with the DevTools protocol of WebView2, the PDF with the silent print of
//! `pdf_print`. A download is cancelled, and [`check_loaded`] tells a failed load from a page.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::Sender;
use std::sync::Arc;

use serde_json::json;
use tauri::{AppHandle, WebviewWindow, WebviewWindowBuilder, Wry};
use webview2_com::CallDevToolsProtocolMethodCompletedHandler;
use windows::Win32::UI::WindowsAndMessaging::{
    GetWindowLongPtrW, SetWindowLongPtrW, SetWindowPos, GWL_EXSTYLE, SWP_NOACTIVATE, SWP_NOSIZE,
    SWP_NOZORDER, SWP_SHOWWINDOW, WS_EX_APPWINDOW, WS_EX_NOACTIVATE, WS_EX_TOOLWINDOW,
};
use windows_core::HSTRING;

use super::{
    ask, devtools, printed_pdf, snapshot_height, Format, RenderError, OFF_SCREEN, RELAYOUT,
    VIEWPORT_WIDTH,
};

type Builder<'a> = WebviewWindowBuilder<'a, Wry, AppHandle>;

const OUTER_HTML: &str =
    r#"{"expression":"document.documentElement.outerHTML","returnByValue":true}"#;

/// Shows the hidden window outside every screen, so that WebView2 draws it: without focus and, as
/// a tool window, without an entry in the taskbar. One call moves and shows it, so it never is on
/// a screen.
pub fn show_off_screen(window: &WebviewWindow) -> Result<(), RenderError> {
    let failed = |e: String| RenderError::Failed(format!("the window of the screenshot: {e}"));
    let hwnd = window.hwnd().map_err(|e| failed(e.to_string()))?;
    let at = OFF_SCREEN as i32;
    let flags = SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE | SWP_SHOWWINDOW;
    // SAFETY: `hwnd` is the handle of the live window; the calls take no pointers of ours.
    unsafe {
        let style = GetWindowLongPtrW(hwnd, GWL_EXSTYLE) & !(WS_EX_APPWINDOW.0 as isize);
        let added = (WS_EX_TOOLWINDOW.0 | WS_EX_NOACTIVATE.0) as isize;
        SetWindowLongPtrW(hwnd, GWL_EXSTYLE, style | added);
        SetWindowPos(hwnd, None, at, at, 0, 0, flags).map_err(|e| failed(e.to_string()))
    }
}

/// Runs on the main thread: calls a method of the DevTools protocol with its parameters as
/// JSON; `reply` gets the answer as JSON text.
fn call_devtools(
    webview: tauri::webview::PlatformWebview,
    method: &str,
    params: &str,
    reply: Sender<Result<String, RenderError>>,
) {
    let done = reply.clone();
    let handler = CallDevToolsProtocolMethodCompletedHandler::create(Box::new(
        move |result: windows_core::Result<()>, answer: String| {
            let answer = result.map(|()| answer);
            let _ = done.send(answer.map_err(|e| RenderError::Failed(e.to_string())));
            Ok(())
        },
    ));
    let (method, params) = (HSTRING::from(method), HSTRING::from(params));
    // SAFETY: COM calls on the main thread, on the objects of the live web view.
    let started = unsafe {
        webview
            .controller()
            .CoreWebView2()
            .and_then(|core| core.CallDevToolsProtocolMethod(&method, &params, &handler))
    };
    if let Err(e) = started {
        let _ = reply.send(Err(RenderError::Failed(e.to_string())));
    }
}

/// [`call_devtools`] from the render thread; the answer, or the limit of [`ask`].
fn call(
    window: &tauri::WebviewWindow,
    method: &'static str,
    params: String,
) -> Result<String, RenderError> {
    ask(window, move |webview, reply| {
        call_devtools(webview, method, &params, reply)
    })
}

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
    let answer = call(window, "Page.getFrameTree", "{}".into());
    answer
        .and_then(|answer| devtools::loaded(&answer, cancelled.load(Ordering::Relaxed)))
        .map_err(|e| RenderError::Failed(format!("{url}: {e}")))
}

/// The HTML of the page as it stands now, after its scripts ran. Blocks, as [`capture`].
pub fn capture_dom(window: &tauri::WebviewWindow) -> Result<String, RenderError> {
    devtools::html(&call(window, "Runtime.evaluate", OUTER_HTML.into())?)
}

/// One format of the loaded page. Blocks, so it must not run on the main thread.
pub fn capture(window: &tauri::WebviewWindow, format: Format) -> Result<Vec<u8>, RenderError> {
    match format {
        Format::Screenshot => full_page_png(window),
        Format::Pdf => printed_pdf(window),
    }
}

/// The PNG of the whole page: the view gets the height of the page through a metrics override,
/// with the scale factor 1 so that the picture is [`VIEWPORT_WIDTH`] pixels wide at every display
/// scale. The override is cleared, so the PDF of the same render sees the window again.
fn full_page_png(window: &tauri::WebviewWindow) -> Result<Vec<u8>, RenderError> {
    let metrics = call(window, "Page.getLayoutMetrics", "{}".into())?;
    let height = snapshot_height(devtools::page_height(&metrics)?);
    let size = json!({
        "width": VIEWPORT_WIDTH as u32,
        "height": height as u32,
        "deviceScaleFactor": 1,
        "mobile": false,
    });
    devtools::then_clear(
        || {
            let method = "Emulation.setDeviceMetricsOverride";
            call(window, method, size.to_string())?;
            std::thread::sleep(RELAYOUT);
            let params = r#"{"format":"png"}"#.into();
            devtools::png(&call(window, "Page.captureScreenshot", params)?)
        },
        || {
            let method = "Emulation.clearDeviceMetricsOverride";
            call(window, method, "{}".into()).map(drop)
        },
    )
}
