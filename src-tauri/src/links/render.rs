//! The optional screenshot and PDF of a link note (#506): with `screenshot` or `pdf` in
//! `links.archive` the archive queue of the desktop app (`links::queue`) loads the page in a hidden
//! webview and stores a PNG and/or a PDF next to the HTML archive. The CLI has no webview and
//! skips both (see `links::archive_page`).
//!
//! The webview follows the security rule of the web tab (#461): its label matches no capability
//! file, so the page has no IPC, and it has its own data store (a private session), so it shares
//! no cookies or storage with the app. Platforms: WebKitGTK (Linux) renders both; WKWebView
//! (macOS) makes the screenshot with `takeSnapshot` and the PDF with the silent print of
//! `pdf_print`; WebView2 (Windows) makes the PDF the same way and has no screenshot yet. All
//! three give the DOM of the page, for the reader text. A format that a platform cannot render
//! is logged and skipped.
//!
//! A debug build can render one page from the command line, for `scripts/link-archive-e2e.mjs`
//! ([`e2e`]).

use std::fmt;
use std::sync::mpsc;
use std::time::Duration;

use tauri::webview::PageLoadEvent;
use tauri::{AppHandle, WebviewUrl, WebviewWindowBuilder};

/// The setting values of `links.archive` that ask for a render.
pub const SCREENSHOT: &str = "screenshot";
pub const PDF: &str = "pdf";
/// The viewport width of the screenshot and the page layout of the PDF.
pub const VIEWPORT_WIDTH: f64 = 1280.0;
const VIEWPORT_HEIGHT: f64 = 800.0;
/// Time after the load event for scripts, fonts and lazy images.
const SETTLE: Duration = Duration::from_millis(1500);
const LOAD_TIMEOUT: Duration = Duration::from_secs(30);
const CAPTURE_TIMEOUT: Duration = Duration::from_secs(60);
/// The screenshot of macOS cuts a higher page here, so the web view stays within what it can draw.
#[cfg(any(target_os = "macos", test))]
const MAX_SNAPSHOT_HEIGHT: f64 = 16384.0;
/// Time for the layout after the web view got the height of the page, also for images that load
/// only when they come into view.
#[cfg(target_os = "macos")]
const RELAYOUT: Duration = Duration::from_millis(1000);
/// Where the window of a screenshot is on macOS: outside every screen. WKWebView draws no more
/// than the first viewport of a hidden window, also after the view got the height of the page.
#[cfg(target_os = "macos")]
const OFF_SCREEN: f64 = -30000.0;
/// The label prefix of the render windows; no capability file names it.
pub const WINDOW_PREFIX: &str = "link-render";

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Format {
    Screenshot,
    Pdf,
}

impl Format {
    /// The format a `links.archive` entry asks for; `html` and unknown values are none.
    pub fn from_setting(value: &str) -> Option<Format> {
        match value {
            SCREENSHOT => Some(Format::Screenshot),
            PDF => Some(Format::Pdf),
            _ => None,
        }
    }

    pub fn name(self) -> &'static str {
        match self {
            Format::Screenshot => SCREENSHOT,
            Format::Pdf => PDF,
        }
    }

    /// The file extension of the archive file.
    pub fn extension(self) -> &'static str {
        match self {
            Format::Screenshot => "png",
            Format::Pdf => "pdf",
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum RenderError {
    Failed(String),
}

impl fmt::Display for RenderError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            RenderError::Failed(m) => f.write_str(m),
        }
    }
}

/// What one render made.
#[derive(Debug, Default)]
pub struct Rendered {
    pub files: Vec<(Format, Result<Vec<u8>, RenderError>)>,
    /// `document.documentElement.outerHTML` after the load, when it was asked for (#928).
    pub dom: Option<Result<String, RenderError>>,
}

/// Renders a page into files. One call serves all formats and the DOM, so the page loads once;
/// without a format and without `dom` it loads nothing.
pub trait Renderer {
    fn render(&self, url: &str, formats: &[Format], dom: bool) -> Rendered;
}

/// The renderer of the app: a hidden webview window.
pub struct AppRenderer {
    app: AppHandle,
}

impl AppRenderer {
    pub fn new(app: AppHandle) -> Self {
        Self { app }
    }

    /// `screenshot`: the window is for a screenshot, which on macOS needs it to be drawn.
    fn load(&self, url: &str, screenshot: bool) -> Result<tauri::WebviewWindow, RenderError> {
        use std::sync::atomic::{AtomicU32, Ordering};
        static NEXT: AtomicU32 = AtomicU32::new(0);
        let parsed: tauri::Url = url
            .parse()
            .map_err(|e| RenderError::Failed(format!("{url}: {e}")))?;
        let label = format!("{WINDOW_PREFIX}-{}", NEXT.fetch_add(1, Ordering::Relaxed));
        let (tx, rx) = mpsc::channel();
        let builder = WebviewWindowBuilder::new(&self.app, label, WebviewUrl::External(parsed))
            .title("Nixe link render")
            // A private session: no cookies or storage shared with the app or earlier renders.
            .incognito(true)
            .inner_size(VIEWPORT_WIDTH, VIEWPORT_HEIGHT)
            .visible(false)
            .focused(false)
            .skip_taskbar(true)
            .on_navigation(|u| matches!(u.scheme(), "http" | "https"))
            .on_page_load(move |_, payload| {
                if payload.event() == PageLoadEvent::Finished {
                    let _ = tx.send(());
                }
            });
        // Shown, but outside the screen and without focus. Without decorations macOS leaves the
        // window there and lets it be higher than the screen.
        #[cfg(target_os = "macos")]
        let builder = if screenshot {
            builder
                .visible(true)
                .decorations(false)
                .shadow(false)
                .position(OFF_SCREEN, OFF_SCREEN)
        } else {
            builder
        };
        #[cfg(not(target_os = "macos"))]
        let _ = screenshot;
        #[cfg(windows)]
        let (builder, download) = windows::cancel_downloads(builder);
        let window = builder
            .build()
            .map_err(|e| RenderError::Failed(e.to_string()))?;
        match rx.recv_timeout(LOAD_TIMEOUT) {
            Ok(()) => {
                std::thread::sleep(SETTLE);
                #[cfg(windows)]
                if let Err(e) = windows::check_loaded(&window, url, &download) {
                    let _ = window.destroy();
                    return Err(e);
                }
                Ok(window)
            }
            Err(_) => {
                let _ = window.destroy();
                Err(RenderError::Failed(format!(
                    "{url}: not loaded within {} s",
                    LOAD_TIMEOUT.as_secs()
                )))
            }
        }
    }
}

impl Renderer for AppRenderer {
    fn render(&self, url: &str, formats: &[Format], dom: bool) -> Rendered {
        if formats.is_empty() && !dom {
            return Rendered::default();
        }
        let window = match self.load(url, formats.contains(&Format::Screenshot)) {
            Ok(w) => w,
            Err(e) => {
                return Rendered {
                    files: formats.iter().map(|f| (*f, Err(e.clone()))).collect(),
                    dom: dom.then_some(Err(e)),
                }
            }
        };
        // The DOM first: a print can change the page.
        let dom = dom.then(|| capture_dom(&window));
        let files = formats
            .iter()
            .map(|format| (*format, capture(&window, *format)))
            .collect();
        let _ = window.destroy();
        Rendered { files, dom }
    }
}

/// The HTML of the loaded page. Blocks, so it must not run on the main thread.
#[cfg(not(windows))]
fn capture_dom(window: &tauri::WebviewWindow) -> Result<String, RenderError> {
    ask(window, platform::capture_dom)
}

/// One format of the loaded page. Blocks, so it must not run on the main thread.
#[cfg(not(windows))]
fn capture(window: &tauri::WebviewWindow, format: Format) -> Result<Vec<u8>, RenderError> {
    // Both take more than one step on macOS: the silent print of the export answers by itself and
    // prints into a file, the snapshot needs the height of the page first.
    #[cfg(target_os = "macos")]
    {
        match format {
            Format::Screenshot => full_page_png(window),
            Format::Pdf => printed_pdf(window),
        }
    }
    #[cfg(target_os = "linux")]
    {
        ask(window, move |webview, reply| {
            platform::capture(webview, format, reply)
        })
    }
}

/// Runs `start` on the main thread and waits for what it sends back.
fn ask<T: Send + 'static>(
    window: &tauri::WebviewWindow,
    start: impl FnOnce(tauri::webview::PlatformWebview, mpsc::Sender<Result<T, RenderError>>)
        + Send
        + 'static,
) -> Result<T, RenderError> {
    let (tx, rx) = mpsc::channel();
    window
        .with_webview(move |webview| start(webview, tx))
        .map_err(|e| RenderError::Failed(e.to_string()))?;
    rx.recv_timeout(CAPTURE_TIMEOUT)
        .unwrap_or_else(|_| Err(RenderError::Failed("timed out".into())))
}

/// The height of the web view for the screenshot: the whole page, at least the viewport and at
/// most [`MAX_SNAPSHOT_HEIGHT`].
#[cfg(any(target_os = "macos", test))]
fn snapshot_height(document: f64) -> f64 {
    document.ceil().clamp(VIEWPORT_HEIGHT, MAX_SNAPSHOT_HEIGHT)
}

/// The PNG of the whole page: `takeSnapshot` draws what the view covers, so the window and the
/// view get the height of the page for it. The PDF of the same render sees the viewport again.
#[cfg(target_os = "macos")]
fn full_page_png(window: &tauri::WebviewWindow) -> Result<Vec<u8>, RenderError> {
    let height = snapshot_height(ask(window, platform::document_height)?);
    let resize = |height: f64| {
        ask(window, move |webview, reply| {
            platform::set_height(webview, height, reply)
        })
    };
    resize(height)?;
    std::thread::sleep(RELAYOUT);
    let png = ask(window, platform::snapshot);
    resize(VIEWPORT_HEIGHT)?;
    png
}

/// The A4 PDF of the page through a temporary file: the archive queue wants the bytes.
#[cfg(any(target_os = "macos", windows))]
fn printed_pdf(window: &tauri::WebviewWindow) -> Result<Vec<u8>, RenderError> {
    use std::sync::atomic::{AtomicU32, Ordering};
    static NEXT: AtomicU32 = AtomicU32::new(0);
    let file = std::env::temp_dir().join(format!(
        "nixe-render-{}-{}.pdf",
        std::process::id(),
        NEXT.fetch_add(1, Ordering::Relaxed)
    ));
    let bytes = crate::pdf_print::print_window(window, &file, "A4")
        .and_then(|()| std::fs::read(&file).map_err(|e| e.to_string()));
    let _ = std::fs::remove_file(&file);
    bytes.map_err(RenderError::Failed)
}

#[cfg(debug_assertions)]
pub mod e2e;

#[cfg(target_os = "linux")]
type Reply = mpsc::Sender<Result<Vec<u8>, RenderError>>;
#[cfg(not(windows))]
type DomReply = mpsc::Sender<Result<String, RenderError>>;

#[cfg(target_os = "linux")]
mod linux;
#[cfg(target_os = "linux")]
use linux as platform;

#[cfg(target_os = "macos")]
mod platform {
    use std::sync::mpsc::Sender;

    use block2::RcBlock;
    use objc2::runtime::AnyObject;
    use objc2::MainThreadMarker;
    use objc2_app_kit::{NSBitmapImageFileType, NSBitmapImageRep, NSImage, NSWindow};
    use objc2_foundation::{NSDictionary, NSError, NSNumber, NSSize, NSString};
    use objc2_web_kit::{WKSnapshotConfiguration, WKWebView};

    use super::{DomReply, RenderError, VIEWPORT_WIDTH};

    const HEIGHT_SCRIPT: &str =
        "Math.max(document.documentElement.scrollHeight, document.body?.scrollHeight ?? 0)";

    /// Runs on the main thread: the HTML of the page as it stands now, after its scripts ran.
    pub fn capture_dom(webview: tauri::webview::PlatformWebview, reply: DomReply) {
        let html = |value: &AnyObject| value.downcast_ref::<NSString>().map(ToString::to_string);
        let script = "document.documentElement.outerHTML";
        run_script(webview, script, html, "the page has no DOM", reply);
    }

    /// Runs on the main thread: the height of the page in CSS pixels.
    pub fn document_height(
        webview: tauri::webview::PlatformWebview,
        reply: Sender<Result<f64, RenderError>>,
    ) {
        let height =
            |value: &AnyObject| value.downcast_ref::<NSNumber>().map(NSNumber::doubleValue);
        run_script(
            webview,
            HEIGHT_SCRIPT,
            height,
            "the page has no height",
            reply,
        );
    }

    /// Runs `script` in the page, which has no IPC, on the main thread; `reply` gets what
    /// `convert` makes of its result, else the error of WebKit or `otherwise`.
    #[expect(
        unsafe_code,
        reason = "evaluateJavaScript of the WKWebView is Objective-C"
    )]
    fn run_script<T: 'static>(
        webview: tauri::webview::PlatformWebview,
        script: &str,
        convert: impl Fn(&AnyObject) -> Option<T> + 'static,
        otherwise: &'static str,
        reply: Sender<Result<T, RenderError>>,
    ) {
        let done = RcBlock::new(move |value: *mut AnyObject, error: *mut NSError| {
            // SAFETY: WebKit passes the result and the error, each valid or null, for this call.
            let (value, error) = unsafe { (value.as_ref(), error.as_ref()) };
            let result = value.and_then(&convert);
            let _ = reply.send(result.ok_or_else(|| failed(error, otherwise)));
        });
        // SAFETY: the pointer is the WKWebView of the live web view, used on the main thread.
        unsafe {
            let view: &WKWebView = &*webview.inner().cast();
            view.evaluateJavaScript_completionHandler(&NSString::from_str(script), Some(&done));
        }
    }

    /// Runs on the main thread: gives the window and the web view this height. Both in one step,
    /// the window first: the view grows with its window, so a window resized later (as
    /// `Window::set_size` does it) adds its growth to the height the view already has.
    #[expect(
        unsafe_code,
        reason = "the window and the web view are Objective-C objects behind pointers"
    )]
    pub fn set_height(
        webview: tauri::webview::PlatformWebview,
        height: f64,
        reply: Sender<Result<(), RenderError>>,
    ) {
        // SAFETY: the pointers are the NSWindow and the WKWebView of the live web view, used on
        // the main thread.
        let (window, view): (&NSWindow, &WKWebView) =
            unsafe { (&*webview.ns_window().cast(), &*webview.inner().cast()) };
        window.setContentSize(NSSize::new(VIEWPORT_WIDTH, height));
        view.setFrameSize(NSSize::new(VIEWPORT_WIDTH, height));
        let _ = reply.send(Ok(()));
    }

    /// Runs on the main thread: the PNG of what the web view covers, [`VIEWPORT_WIDTH`] points
    /// wide.
    #[expect(unsafe_code, reason = "takeSnapshot of the WKWebView is Objective-C")]
    pub fn snapshot(
        webview: tauri::webview::PlatformWebview,
        reply: Sender<Result<Vec<u8>, RenderError>>,
    ) {
        let Some(mtm) = MainThreadMarker::new() else {
            let _ = reply.send(Err(RenderError::Failed("not on the main thread".into())));
            return;
        };
        let done = RcBlock::new(move |image: *mut NSImage, error: *mut NSError| {
            // SAFETY: WebKit passes the image and the error, each valid or null, for this call.
            let (image, error) = unsafe { (image.as_ref(), error.as_ref()) };
            let _ = reply.send(match image {
                Some(image) => png(image),
                None => Err(failed(error, "WKWebView made no snapshot")),
            });
        });
        // SAFETY: as in `run_script`.
        unsafe {
            let view: &WKWebView = &*webview.inner().cast();
            let configuration = WKSnapshotConfiguration::new(mtm);
            configuration.setSnapshotWidth(Some(&NSNumber::numberWithDouble(VIEWPORT_WIDTH)));
            view.takeSnapshotWithConfiguration_completionHandler(Some(&configuration), &done);
        }
    }

    #[expect(unsafe_code, reason = "the PNG encoding of AppKit is Objective-C")]
    fn png(image: &NSImage) -> Result<Vec<u8>, RenderError> {
        let bitmap = image
            .TIFFRepresentation()
            .and_then(|tiff| NSBitmapImageRep::imageRepWithData(&tiff))
            .ok_or_else(|| RenderError::Failed("the snapshot is empty".into()))?;
        // SAFETY: an empty dictionary has no value of a wrong type.
        let data = unsafe {
            bitmap.representationUsingType_properties(
                NSBitmapImageFileType::PNG,
                &NSDictionary::new(),
            )
        };
        data.map(|data| data.to_vec())
            .ok_or_else(|| RenderError::Failed("the snapshot is not a PNG".into()))
    }

    fn failed(error: Option<&NSError>, otherwise: &str) -> RenderError {
        RenderError::Failed(error.map_or_else(
            || otherwise.into(),
            |e| e.localizedDescription().to_string(),
        ))
    }
}

#[cfg(any(windows, test))]
mod devtools;

#[cfg(windows)]
mod windows;
#[cfg(windows)]
use windows::{capture, capture_dom};

#[cfg(windows)]
mod platform {
    use std::sync::mpsc::Sender;

    use webview2_com::CallDevToolsProtocolMethodCompletedHandler;
    use windows_core::HSTRING;

    use super::RenderError;

    /// Runs on the main thread: calls a method of the DevTools protocol with its parameters as
    /// JSON; `reply` gets the answer as JSON text.
    #[expect(unsafe_code, reason = "WebView2 is a COM API")]
    pub fn call_devtools(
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
}

#[cfg(test)]
mod tests;
