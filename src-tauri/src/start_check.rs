//! The start check of a debug build (`scripts/start-check-e2e.mjs`, #1950): with
//! `NIXE_START_E2E=<result file>` the app writes which vault and note are open, the text of the
//! note on screen and every CSP violation since the start, then quits. A release build does not
//! have it, and without the variable nothing of it runs.

use std::ffi::OsString;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};

use serde::{Deserialize, Serialize};
use tauri::plugin::{Builder, TauriPlugin};
use tauri::{Listener, Manager};

/// The file that the result goes to.
pub const RESULT_ENV: &str = "NIXE_START_E2E";
/// The event of `page.js` with what the page saw.
const EVENT: &str = "nixe-start-check";

/// What the page sends.
#[derive(Debug, Default, Deserialize)]
pub struct Page {
    text: String,
    violations: Vec<String>,
}

/// The result file.
#[derive(Debug, PartialEq, Eq, Serialize)]
pub struct Report {
    vault: Option<String>,
    note: Option<String>,
    text: String,
    missing: Vec<&'static str>,
    violations: Vec<String>,
}

impl Report {
    fn new(page: Page, vault: Option<&Path>, note: Option<&Path>) -> Report {
        let mut missing = Vec::new();
        if vault.is_none() {
            missing.push("an open vault");
        }
        if note.is_none() {
            missing.push("an open note");
        }
        if page.text.trim().is_empty() {
            missing.push("the rendered text of a note");
        }
        Report {
            vault: vault.map(crate::path_to_string),
            note: note.map(crate::path_to_string),
            text: page.text,
            missing,
            violations: page.violations,
        }
    }

    /// Writes under another name first: the file is complete as soon as it exists.
    fn write(&self, file: &Path) -> std::io::Result<()> {
        let mut part = file.as_os_str().to_owned();
        part.push(".part");
        std::fs::write(&part, serde_json::to_vec_pretty(self)?)?;
        std::fs::rename(&part, file)
    }
}

/// The result file that the variable names; `None` without it or when it is empty.
pub fn result_file(value: Option<OsString>) -> Option<PathBuf> {
    value.filter(|v| !v.is_empty()).map(PathBuf::from)
}

/// The plugin of a checking run: the page script, and the end of the app with its report.
pub fn plugin(result: PathBuf) -> TauriPlugin<tauri::Wry> {
    Builder::new("start-check")
        .js_init_script(include_str!("start_check/page.js").to_string())
        .setup(move |app, _| {
            let handle = app.clone();
            let reported = AtomicBool::new(false);
            app.listen_any(EVENT, move |event| {
                if reported.swap(true, Ordering::SeqCst) {
                    return;
                }
                let state = handle.state::<crate::AppState>();
                let vault = state.vault_root.lock().unwrap().clone();
                let note = state.open_file.lock().unwrap().clone();
                let written = serde_json::from_str::<Page>(event.payload())
                    .map_err(std::io::Error::from)
                    .and_then(|page| {
                        Report::new(page, vault.as_deref(), note.as_deref()).write(&result)
                    });
                if let Err(e) = &written {
                    eprintln!("nixe: start check not written: {e}");
                }
                handle.exit(i32::from(written.is_err()));
            });
            Ok(())
        })
        .build()
}

#[cfg(test)]
mod tests;
