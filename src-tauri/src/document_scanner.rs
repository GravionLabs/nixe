//! *Scan document* (#1399, `docs/ios.md`, "Document scanner"): the document camera of iOS
//! (VisionKit) scans pages, and each page goes into the inbox like a picked photo.
//!
//! The camera is shown by `DocumentScanner.swift` in the app target: Swift because VisionKit has no
//! Rust binding and the Swift compiler checks its calls (ADR 0004, amendment). It exports one C
//! function, `nixe_scan_document`, which writes the pages losslessly as `01.png`, `02.png`, … into
//! a new temporary folder and then calls back once with that folder and the page count (`0`:
//! cancelled, `-1`: failed, the folder argument then holds the reason). [`save_pages`] hands each
//! page to [`attachments::save_to_inbox`] as `Scan <YYYYMMDDHHmmss> – Seite 01.png` (`Page`
//! outside a German vault), so the inbox conversion writes one JPEG per page and each page is
//! compressed once, and removes the folder afterwards, also after a failure.

use std::path::{Path, PathBuf};

use chrono::{DateTime, TimeZone};
use tauri::State;

use crate::attachments::{self, Attached};
use crate::command_error::CommandError;
use crate::commands::files::vault_root_of;
use crate::photo::page_word;
use crate::vault::config::Config;
use crate::AppState;

/// What the scanner reported.
#[derive(Debug, PartialEq, Eq)]
#[cfg_attr(
    not(any(test, target_os = "ios")),
    expect(dead_code, reason = "only the iOS scanner reports pages or a cancel")
)]
pub enum Scanned {
    /// The folder with `01.png` … and the number of pages.
    Pages(PathBuf, usize),
    Cancelled,
    /// Why the scanner could not run or write the pages.
    Failed(String),
}

#[cfg_attr(
    not(any(test, target_os = "ios")),
    expect(dead_code, reason = "the callback of the iOS scanner")
)]
impl Scanned {
    /// The callback of `nixe_scan_document`: `text` is the folder, or the reason when `pages` is
    /// negative.
    fn from_callback(text: String, pages: i32) -> Self {
        match usize::try_from(pages) {
            Ok(0) => Scanned::Cancelled,
            Ok(count) => Scanned::Pages(PathBuf::from(text), count),
            Err(_) if text.is_empty() => Scanned::Failed("the document scanner failed".into()),
            Err(_) => Scanned::Failed(text),
        }
    }
}

/// The name of page `number` (from 1) of a scan made at `at`.
fn page_name<Tz: TimeZone>(at: &DateTime<Tz>, language: Option<&str>, number: usize) -> String
where
    Tz::Offset: std::fmt::Display,
{
    let stamp = at.format("%Y%m%d%H%M%S");
    format!("Scan {stamp} – {} {number:02}.png", page_word(language))
}

/// Saves the `count` pages in `dir` into the inbox of the vault at `root`, in page order, and
/// removes `dir`. A page that cannot be read or saved stops the run with its reason; the pages
/// saved before it stay in the inbox.
pub fn save_pages<Tz: TimeZone>(
    root: &Path,
    dir: &Path,
    count: usize,
    at: &DateTime<Tz>,
) -> Result<Vec<Attached>, String>
where
    Tz::Offset: std::fmt::Display,
{
    let saved = save_each(root, dir, count, at);
    if let Err(e) = std::fs::remove_dir_all(dir) {
        log::warn!("scan: the temporary pages were not removed: {e}");
    }
    saved
}

fn save_each<Tz: TimeZone>(
    root: &Path,
    dir: &Path,
    count: usize,
    at: &DateTime<Tz>,
) -> Result<Vec<Attached>, String>
where
    Tz::Offset: std::fmt::Display,
{
    let language = Config::load(root).language();
    (1..=count)
        .map(|number| {
            let file = dir.join(format!("{number:02}.png"));
            let bytes = std::fs::read(&file).map_err(|e| format!("page {number}: {e}"))?;
            let name = page_name(at, language.as_deref(), number);
            attachments::save_to_inbox(root, &name, &bytes)
        })
        .collect()
}

/// Shows the document camera and waits until it closes.
#[cfg(target_os = "ios")]
async fn scan() -> Scanned {
    let pending = ios::start();
    tauri::async_runtime::spawn_blocking(move || pending.recv())
        .await
        .ok()
        .and_then(Result::ok)
        .unwrap_or_else(|| Scanned::Failed("the document scanner did not answer".into()))
}

#[cfg(not(target_os = "ios"))]
async fn scan() -> Scanned {
    Scanned::Failed("the document scanner exists on the iPhone only".into())
}

/// Scans pages into the inbox of the open vault; `None` when the scan was cancelled.
#[tauri::command]
pub(crate) async fn scan_document(
    state: State<'_, AppState>,
) -> Result<Option<Vec<Attached>>, CommandError> {
    let root = vault_root_of(&state)?;
    match scan().await {
        Scanned::Cancelled => Ok(None),
        Scanned::Failed(reason) => Err(reason.into()),
        Scanned::Pages(dir, count) => save_pages(&root, &dir, count, &chrono::Local::now())
            .map(Some)
            .map_err(Into::into),
    }
}

#[cfg(target_os = "ios")]
#[expect(
    unsafe_code,
    reason = "the document camera is shown by Swift (DocumentScanner.swift) behind a C function"
)]
mod ios {
    use std::ffi::{c_char, c_void, CStr};
    use std::sync::mpsc::{channel, Receiver, Sender};

    use super::Scanned;

    type Done = extern "C" fn(context: *mut c_void, text: *const c_char, pages: i32);

    extern "C" {
        /// `DocumentScanner.swift`: shows the camera and calls `done` exactly once with `context`.
        fn nixe_scan_document(context: *mut c_void, done: Done);
    }

    /// Starts the scanner; the receiver gets what it reported.
    pub(super) fn start() -> Receiver<Scanned> {
        let (tx, rx) = channel::<Scanned>();
        let context = Box::into_raw(Box::new(tx)).cast::<c_void>();
        // SAFETY: `done` matches the C signature Swift calls, and Swift passes `context` back
        // exactly once, so the box is taken back exactly once.
        unsafe { nixe_scan_document(context, done) };
        rx
    }

    extern "C" fn done(context: *mut c_void, text: *const c_char, pages: i32) {
        // SAFETY: `context` is the box leaked in `start`, handed back once.
        let tx = unsafe { Box::from_raw(context.cast::<Sender<Scanned>>()) };
        let text = if text.is_null() {
            String::new()
        } else {
            // SAFETY: Swift passes a NUL-terminated string that lives during the call.
            unsafe { CStr::from_ptr(text) }
                .to_string_lossy()
                .into_owned()
        };
        // The command may have stopped waiting; then nobody needs the result.
        let _ = tx.send(Scanned::from_callback(text, pages));
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use chrono::{FixedOffset, TimeZone};
    use std::fs;

    fn at() -> DateTime<FixedOffset> {
        FixedOffset::east_opt(3600)
            .unwrap()
            .with_ymd_and_hms(2026, 12, 30, 9, 5, 7)
            .unwrap()
    }

    /// A vault with the conversion off, so the pages are written as they are.
    fn vault(language: Option<&str>) -> tempfile::TempDir {
        let root = tempfile::tempdir().unwrap();
        fs::create_dir(root.path().join(".nixe")).unwrap();
        let lang = language.map_or(String::new(), |l| format!(r#""language": "{l}", "#));
        fs::write(
            root.path().join(".nixe/config.json"),
            format!(r#"{{{lang}"inbox": {{"convert": false}}}}"#),
        )
        .unwrap();
        root
    }

    fn pages(count: usize) -> tempfile::TempDir {
        let dir = tempfile::tempdir().unwrap();
        for n in 1..=count {
            fs::write(dir.path().join(format!("{n:02}.png")), format!("page {n}")).unwrap();
        }
        dir
    }

    #[test]
    fn the_swift_scanner_is_built_into_the_app() {
        let apple = Path::new(env!("CARGO_MANIFEST_DIR")).join("gen/apple");
        let swift = fs::read_to_string(apple.join("Sources/nixe/DocumentScanner.swift")).unwrap();
        assert!(swift.contains("@_cdecl(\"nixe_scan_document\")"));
        let project = fs::read_to_string(apple.join("nixe.xcodeproj/project.pbxproj")).unwrap();
        assert!(project.contains("/* DocumentScanner.swift in Sources */,"));
    }

    #[test]
    fn a_page_is_named_after_the_time_and_the_language() {
        assert_eq!(
            page_name(&at(), Some("de"), 1),
            "Scan 20261230090507 – Seite 01.png"
        );
        assert_eq!(
            page_name(&at(), Some("en"), 12),
            "Scan 20261230090507 – Page 12.png"
        );
        assert_eq!(
            page_name(&at(), None, 3),
            "Scan 20261230090507 – Page 03.png"
        );
    }

    #[test]
    fn the_callback_tells_pages_a_cancel_and_a_failure_apart() {
        assert_eq!(
            Scanned::from_callback("/tmp/scan".into(), 2),
            Scanned::Pages(PathBuf::from("/tmp/scan"), 2)
        );
        assert_eq!(Scanned::from_callback(String::new(), 0), Scanned::Cancelled);
        assert_eq!(
            Scanned::from_callback("no camera".into(), -1),
            Scanned::Failed("no camera".into())
        );
        assert_eq!(
            Scanned::from_callback(String::new(), -1),
            Scanned::Failed("the document scanner failed".into())
        );
    }

    #[test]
    fn every_page_goes_into_the_inbox_in_order_and_the_folder_is_removed() {
        let root = vault(Some("de"));
        let scan = pages(2);
        let dir = scan.path().to_path_buf();
        let saved = save_pages(root.path(), &dir, 2, &at()).unwrap();
        let paths: Vec<_> = saved.iter().flat_map(|a| a.paths.clone()).collect();
        assert_eq!(
            paths,
            [
                "Inbox/Scan 20261230090507 – Seite 01.png",
                "Inbox/Scan 20261230090507 – Seite 02.png"
            ]
        );
        assert_eq!(
            fs::read_to_string(root.path().join(&paths[1])).unwrap(),
            "page 2"
        );
        assert!(!dir.exists());
    }

    #[test]
    fn a_missing_page_is_an_error_and_the_folder_is_still_removed() {
        let root = vault(None);
        let scan = pages(1);
        let dir = scan.path().to_path_buf();
        let err = save_pages(root.path(), &dir, 2, &at()).unwrap_err();
        assert!(err.starts_with("page 2: "), "{err}");
        assert!(root
            .path()
            .join("Inbox/Scan 20261230090507 – Page 01.png")
            .exists());
        assert!(!dir.exists());
    }
}
