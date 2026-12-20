//! The optional screenshot and PDF of a link note (#506): with `screenshot` or `pdf` in
//! `links.archive` the archive queue of the desktop app (`links::queue`) loads the page in a hidden
//! webview and stores a PNG and/or a PDF next to the HTML archive. The CLI has no webview and
//! skips both (see `links::archive_page`).
//!
//! The webview follows the security rule of the web tab (#461): its label matches no capability
//! file, so the page has no IPC, and it has its own data store (a private session), so it shares
//! no cookies or storage with the app. Platforms: WebKitGTK (Linux) renders both; WKWebView
//! (macOS) makes the screenshot with `takeSnapshot` and the PDF with the silent print of
//! `pdf_print`; the rest is not wired yet, a format that a platform cannot render is logged and
//! skipped.
//!
//! A debug build can render one page from the command line, for `scripts/link-archive-e2e.mjs`
//! ([`e2e`]).

use crate::command_error::CommandError;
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
    /// The platform has no way to make this format (yet).
    #[cfg_attr(
        all(target_os = "linux", not(test)),
        expect(dead_code, reason = "WebKitGTK makes both formats and the DOM")
    )]
    Unsupported(String),
    Failed(String),
}

impl fmt::Display for RenderError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            RenderError::Unsupported(m) | RenderError::Failed(m) => f.write_str(m),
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
        let window = builder
            .build()
            .map_err(|e| RenderError::Failed(e.to_string()))?;
        match rx.recv_timeout(LOAD_TIMEOUT) {
            Ok(()) => {
                std::thread::sleep(SETTLE);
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
        let dom = dom.then(|| ask(&window, platform::capture_dom));
        let files = formats
            .iter()
            .map(|format| (*format, capture(&window, *format)))
            .collect();
        let _ = window.destroy();
        Rendered { files, dom }
    }
}

/// One format of the loaded page. Blocks, so it must not run on the main thread.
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
    #[cfg(not(target_os = "macos"))]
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
#[cfg(target_os = "macos")]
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

/// The render from the command line of a debug build, for the end-to-end check of the screenshot
/// and the PDF in a real web view (`scripts/link-archive-e2e.mjs`). A release build does not have it.
#[cfg(debug_assertions)]
pub mod e2e {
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
    /// WebKitGTK makes no snapshot of the hidden window under Xvfb.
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

    /// Writes the [`FORMATS`] of each render into the folder; an error is the first thing that failed.
    pub fn write(renderer: &dyn Renderer, url: &str, out: &Path) -> Result<(), String> {
        std::fs::create_dir_all(out).map_err(|e| e.to_string())?;
        for name in FILES {
            for (format, result) in renderer.render(url, FORMATS, false).files {
                let bytes = result.map_err(|e| format!("{}: {e}", format.name()))?;
                let file = out.join(format!("{name}.{}", format.extension()));
                std::fs::write(file, bytes).map_err(|e| e.to_string())?;
            }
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
}

/// What the New Link dialog asks for; a blank description leaves the one of the page.
fn link_request(
    url: String,
    tags: Vec<String>,
    folder: Option<String>,
    description: Option<String>,
) -> super::ClipRequest {
    super::ClipRequest {
        url: url.trim().to_string(),
        tags,
        folder,
        description: description
            .map(|d| d.split_whitespace().collect::<Vec<_>>().join(" "))
            .filter(|d| !d.is_empty()),
        ..super::ClipRequest::default()
    }
}

/// Saves the page of `url` as a link note (the New Link dialog) like `nixe clip` and returns as
/// soon as the note is written; the copies of `links.archive` are made by the queue of the app
/// (`links::queue`). A URL that is saved already gives that note (`created: false`); a page that
/// cannot be fetched is saved with the URL (`fetchError`).
#[tauri::command]
pub async fn clip_link(
    app: AppHandle,
    root: String,
    url: String,
    tags: Vec<String>,
    folder: Option<String>,
    description: Option<String>,
) -> Result<super::LinkSaved, CommandError> {
    use tauri::Manager;
    let data_dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    app.state::<crate::access::Access>()
        .folder(std::path::Path::new(&root))?;
    crate::command_error::blocking(move || {
        let (mut saved, deferred) = super::save_link(
            std::path::Path::new(&root),
            &data_dir,
            link_request(url, tags, folder, description),
            &chrono::Local::now().fixed_offset(),
            &super::fetch::fetch,
        )
        .map_err(|e| e.to_string())?;
        super::queue::hand_over(&app, &mut saved, deferred);
        Ok(saved)
    })
    .await
}

#[cfg(not(target_os = "macos"))]
type Reply = mpsc::Sender<Result<Vec<u8>, RenderError>>;
type DomReply = mpsc::Sender<Result<String, RenderError>>;

#[cfg(target_os = "linux")]
mod platform {
    use super::{DomReply, Format, RenderError, Reply};
    use javascriptcore::ValueExt;
    use webkit2gtk::{
        PrintOperation, PrintOperationExt, SnapshotOptions, SnapshotRegion, WebViewExt,
    };

    /// Runs on the main thread: the HTML of the page as it stands now, after its scripts ran. The
    /// script runs in the page, which has no IPC; the result comes back through WebKit.
    // `evaluate_javascript` needs the `v2_40` feature of webkit2gtk, which wry does not enable.
    #[expect(
        deprecated,
        reason = "`evaluate_javascript` needs a feature wry does not enable"
    )]
    pub fn capture_dom(webview: tauri::webview::PlatformWebview, reply: DomReply) {
        webview.inner().run_javascript(
            "document.documentElement.outerHTML",
            gtk::gio::Cancellable::NONE,
            move |result| {
                let _ = reply.send(
                    result
                        .map_err(|e| RenderError::Failed(e.to_string()))
                        .and_then(|r| {
                            r.js_value()
                                .filter(|v| v.is_string())
                                .map(|v| v.to_str().to_string())
                                .ok_or_else(|| RenderError::Failed("the page has no DOM".into()))
                        }),
                );
            },
        );
    }

    /// Runs on the main thread; the answer comes through `reply` when WebKit is done.
    pub fn capture(webview: tauri::webview::PlatformWebview, format: Format, reply: Reply) {
        let view = webview.inner();
        match format {
            Format::Screenshot => view.snapshot(
                SnapshotRegion::FullDocument,
                SnapshotOptions::NONE,
                gtk::gio::Cancellable::NONE,
                move |result| {
                    let _ = reply.send(
                        result
                            .map_err(|e| RenderError::Failed(e.to_string()))
                            .and_then(png),
                    );
                },
            ),
            Format::Pdf => pdf(&view, reply),
        }
    }

    fn png(surface: gtk::cairo::Surface) -> Result<Vec<u8>, RenderError> {
        let failed = |e: String| RenderError::Failed(e);
        let image = gtk::cairo::ImageSurface::try_from(surface)
            .map_err(|_| failed("the snapshot is not an image".into()))?;
        let mut bytes = Vec::new();
        image
            .write_to_png(&mut bytes)
            .map_err(|e| failed(e.to_string()))?;
        Ok(bytes)
    }

    /// WebKitGTK prints through GTK; the print settings name a file, no dialog opens.
    fn pdf(view: &webkit2gtk::WebView, reply: Reply) {
        let path = std::env::temp_dir().join(format!(
            "nixe-render-{}-{:?}.pdf",
            std::process::id(),
            std::time::Instant::now()
        ));
        let path = path.to_string_lossy().replace(' ', "_");
        let settings = gtk::PrintSettings::new();
        // Without a printer WebKit takes the default printer of the system, and fails without one.
        // The name of the printer of the file backend is translated by GTK.
        settings.set_printer(&gtk::glib::dgettext(Some("gtk30"), "Print to File"));
        settings.set("output-uri", Some(&format!("file://{path}")));
        settings.set("output-file-format", Some("pdf"));
        settings.set_paper_size(&gtk::PaperSize::new(Some("iso_a4")));
        let operation = PrintOperation::new(view);
        operation.set_print_settings(&settings);
        let (done, failed) = (reply.clone(), reply);
        let file = path.clone();
        operation.connect_finished(move |_| {
            let bytes = std::fs::read(&file).map_err(|e| RenderError::Failed(e.to_string()));
            let _ = std::fs::remove_file(&file);
            let _ = done.send(bytes);
        });
        operation.connect_failed(move |_, e| {
            let _ = failed.send(Err(RenderError::Failed(e.to_string())));
        });
        operation.print();
    }
}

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

    pub fn capture_dom(_: tauri::webview::PlatformWebview, reply: DomReply) {
        let _ = reply.send(Err(RenderError::Unsupported(
            "the rendered page is not available on this platform yet".into(),
        )));
    }

    /// Runs on the main thread: the height of the page in CSS pixels.
    #[expect(
        unsafe_code,
        reason = "evaluateJavaScript of the WKWebView is Objective-C"
    )]
    pub fn document_height(
        webview: tauri::webview::PlatformWebview,
        reply: Sender<Result<f64, RenderError>>,
    ) {
        let done = RcBlock::new(move |value: *mut AnyObject, error: *mut NSError| {
            // SAFETY: WebKit passes the result and the error, each valid or null, for this call.
            let (value, error) = unsafe { (value.as_ref(), error.as_ref()) };
            let height = value
                .and_then(|v| v.downcast_ref::<NSNumber>())
                .map(NSNumber::doubleValue);
            let _ = reply.send(height.ok_or_else(|| failed(error, "the page has no height")));
        });
        // SAFETY: the pointer is the WKWebView of the live web view, used on the main thread.
        unsafe {
            let view: &WKWebView = &*webview.inner().cast();
            view.evaluateJavaScript_completionHandler(
                &NSString::from_str(HEIGHT_SCRIPT),
                Some(&done),
            );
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
        // SAFETY: as in `document_height`.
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

#[cfg(not(any(target_os = "linux", target_os = "macos")))]
mod platform {
    use super::{DomReply, Format, RenderError, Reply};

    pub fn capture_dom(_: tauri::webview::PlatformWebview, reply: DomReply) {
        let _ = reply.send(Err(RenderError::Unsupported(
            "the rendered page is not available on this platform yet".into(),
        )));
    }

    /// Both formats of WebView2 (`CapturePreview`, `PrintToPdf`) are not wired yet: the format is
    /// `unavailable` with this reason (`links::queue`).
    pub fn capture(_: tauri::webview::PlatformWebview, format: Format, reply: Reply) {
        let _ = reply.send(Err(RenderError::Unsupported(format!(
            "{} is not available on this platform yet",
            format.name()
        ))));
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::links::fetch::Page;
    use crate::links::{ClipError, ClipRequest, LinkSaved};
    use crate::test_dir::TestDir;

    fn page(_: &str) -> Result<Page, String> {
        Ok(Page {
            bytes: br#"<html><head><title>Page title</title><meta name="description" content="Of the page"></head><body><p>Hello there, this is a page with some text.</p></body></html>"#.to_vec(),
            content_type: Some("text/html".into()),
        })
    }

    fn down(_: &str) -> Result<Page, String> {
        Err("network unreachable".into())
    }

    fn save(
        root: &std::path::Path,
        request: ClipRequest,
        fetcher: crate::links::fetch::Fetcher,
    ) -> Result<LinkSaved, ClipError> {
        let now = chrono::DateTime::parse_from_rfc3339("2026-11-29T09:30:00+01:00").unwrap();
        let data = root.with_extension("data");
        crate::links::save_link(root, &data, request, &now, fetcher).map(|(saved, _)| saved)
    }

    #[test]
    fn the_dialog_saves_into_the_collection_with_its_tags_and_description() {
        let root = TestDir::nested("nixe-newlink-", "vault");
        let request = link_request(
            " https://example.com/a ".into(),
            vec!["#reading".into()],
            Some("Links/Recipes".into()),
            Some("My own\nwords".into()),
        );
        let saved = save(&root, request.clone(), &page).unwrap();
        assert!(saved.created);
        assert_eq!(saved.fetch_error, None);
        assert!(saved.path.ends_with("/Links/Recipes/Page title.md"));
        let text = std::fs::read_to_string(&saved.path).unwrap();
        assert!(text.contains("https://example.com/a"), "{text}");
        assert!(text.contains("reading"), "{text}");
        assert!(text.contains("My own words"), "{text}");
        assert!(!text.contains("Of the page"), "{text}");
        assert!(text.contains("## Archive"), "{text}");

        let again = save(&root, request, &page).unwrap();
        assert!(!again.created);
        assert_eq!(again.path, saved.path);
    }

    #[test]
    fn a_blank_description_keeps_the_one_of_the_page() {
        let root = TestDir::nested("nixe-newlink-", "vault");
        let url = "https://example.com/b".to_string();
        let request = link_request(url, Vec::new(), None, Some("  ".into()));
        let saved = save(&root, request, &page).unwrap();
        let text = std::fs::read_to_string(&saved.path).unwrap();
        assert!(text.contains("Of the page"), "{text}");
    }

    #[test]
    fn without_network_the_note_holds_the_url_and_no_reader_text() {
        let root = TestDir::nested("nixe-newlink-", "vault");
        std::fs::create_dir_all(root.join(".nixe")).unwrap();
        let config = r#"{"links":{"archive":["html"]}}"#;
        std::fs::write(root.join(".nixe/config.json"), config).unwrap();
        let url = "https://example.com/c".to_string();
        let request = link_request(url, vec!["later".into()], None, None);
        let saved = save(&root, request, &down).unwrap();
        assert!(saved.created);
        assert_eq!(saved.fetch_error.as_deref(), Some("network unreachable"));
        let text = std::fs::read_to_string(&saved.path).unwrap();
        assert!(text.contains("https://example.com/c"), "{text}");
        assert!(text.contains("later"), "{text}");
        assert!(!text.contains("## Archive"), "{text}");
        assert!(!root.join("Links/.archive").exists());
    }

    #[test]
    fn an_invalid_url_is_an_error_and_writes_nothing() {
        let root = TestDir::nested("nixe-newlink-", "vault");
        let url = "file:///etc/passwd".to_string();
        let request = link_request(url, Vec::new(), None, None);
        let error = save(&root, request, &page).unwrap_err();
        assert!(matches!(error, ClipError::Url(_)));
        assert!(!root.join("Links").exists());
    }

    /// Answers every render with the same result.
    #[cfg(debug_assertions)]
    struct Fixed(Result<Vec<u8>, RenderError>);

    #[cfg(debug_assertions)]
    impl Renderer for Fixed {
        fn render(&self, _: &str, formats: &[Format], _: bool) -> Rendered {
            Rendered {
                files: formats.iter().map(|f| (*f, self.0.clone())).collect(),
                dom: None,
            }
        }
    }

    #[cfg(debug_assertions)]
    #[test]
    fn the_command_line_render_needs_the_url_and_the_folder() {
        let value = |v: &str| Some(std::ffi::OsString::from(v));
        let request = e2e::Request::new(value("http://127.0.0.1:1/"), value("out")).unwrap();
        assert_eq!(request.url, "http://127.0.0.1:1/");
        assert_eq!(request.out, std::path::PathBuf::from("out"));
        assert_eq!(e2e::Request::new(value("http://x/"), None), None);
        assert_eq!(e2e::Request::new(None, value("out")), None);
        assert_eq!(e2e::Request::new(value(""), value("out")), None);
        assert_eq!(e2e::Request::new(value("http://x/"), value("")), None);
    }

    #[cfg(debug_assertions)]
    #[test]
    fn the_command_line_render_writes_the_files_of_both_renders() {
        let dir = TestDir::new("nixe-render-e2e-");
        let out = dir.join("out");
        e2e::write(&Fixed(Ok(b"%PDF-x".to_vec())), "http://x/", &out).unwrap();
        for name in ["page", "page-2"] {
            for format in e2e::FORMATS {
                let file = out.join(format!("{name}.{}", format.extension()));
                assert_eq!(std::fs::read(file).unwrap(), b"%PDF-x");
            }
        }
        let failed = Fixed(Err(RenderError::Failed("no page".into())));
        let error = e2e::write(&failed, "http://x/", &dir.join("none")).unwrap_err();
        let first = e2e::FORMATS[0].name();
        assert_eq!(error, format!("{first}: no page"));
    }

    #[test]
    fn the_settings_name_their_formats() {
        assert_eq!(Format::from_setting("screenshot"), Some(Format::Screenshot));
        assert_eq!(Format::from_setting("pdf"), Some(Format::Pdf));
        assert_eq!(Format::from_setting("html"), None);
        assert_eq!(Format::Screenshot.extension(), "png");
        assert_eq!(Format::Pdf.extension(), "pdf");
    }

    #[test]
    fn the_snapshot_covers_the_page_up_to_its_limit() {
        assert_eq!(snapshot_height(3000.0), 3000.0);
        assert_eq!(snapshot_height(3000.2), 3001.0);
        assert_eq!(snapshot_height(120.0), VIEWPORT_HEIGHT);
        assert_eq!(snapshot_height(100_000.0), 16384.0);
    }

    /// The render window has no IPC: no capability file may name its label (#461).
    #[test]
    fn no_capability_reaches_the_render_windows() {
        let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("capabilities");
        let mut seen = 0;
        for entry in std::fs::read_dir(dir).unwrap() {
            let text = std::fs::read_to_string(entry.unwrap().path()).unwrap();
            let json: serde_json::Value = serde_json::from_str(&text).unwrap();
            seen += 1;
            assert!(json.get("webviews").is_none(), "{text}");
            for window in json["windows"].as_array().into_iter().flatten() {
                let pattern = window.as_str().unwrap();
                let label = format!("{WINDOW_PREFIX}-0");
                let hit = match pattern.strip_suffix('*') {
                    Some(prefix) => label.starts_with(prefix),
                    None => pattern == label,
                };
                assert!(!hit, "{pattern} reaches the render window");
            }
        }
        assert!(seen > 0);
    }
}
