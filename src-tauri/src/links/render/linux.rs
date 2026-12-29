//! The WebKitGTK side of the render window (`links::render`): DOM, screenshot and PDF.

use super::{DomReply, Format, RenderError, Reply};
use javascriptcore::ValueExt;
use webkit2gtk::{PrintOperation, PrintOperationExt, SnapshotOptions, SnapshotRegion, WebViewExt};

/// Runs on the main thread: the HTML of the page as it stands now, after its scripts ran. The
/// script runs in the page, which has no IPC; the result comes back through WebKit.
pub fn capture_dom(webview: tauri::webview::PlatformWebview, reply: DomReply) {
    webview.inner().evaluate_javascript(
        "document.documentElement.outerHTML",
        None,
        None,
        gtk::gio::Cancellable::NONE,
        move |result| {
            let _ = reply.send(
                result
                    .map_err(|e| RenderError::Failed(e.to_string()))
                    .and_then(|value| {
                        value
                            .is_string()
                            .then(|| value.to_str().to_string())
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
