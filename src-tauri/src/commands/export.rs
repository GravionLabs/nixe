//! Commands of the export: `nixe export` and the export of a note, a folder or a site.

use crate::command_error::CommandError;
#[cfg(desktop)]
use crate::{cli_export, pdf_print};
use crate::{site, vault, AppState};
#[cfg(desktop)]
use std::io::Write as _;
use std::path::{Path, PathBuf};

#[cfg(desktop)]
use tauri::Manager;
use tauri::State;

use crate::access::Access;

#[tauri::command]
pub(crate) fn take_pending_file(state: State<'_, AppState>) -> Option<String> {
    state.pending_file.lock().unwrap().take()
}

#[cfg(desktop)]
#[tauri::command]
pub(crate) fn take_pending_export(state: State<'_, AppState>) -> Option<cli_export::ExportRequest> {
    state.pending_export.lock().unwrap().take()
}

/// Ends a headless `nixe export`: the file path goes to stdout, an error to stderr.
#[cfg(desktop)]
#[tauri::command]
pub(crate) fn finish_export(state: State<'_, AppState>, code: i32, message: String) {
    if !state
        .headless_export
        .load(std::sync::atomic::Ordering::SeqCst)
    {
        return;
    }
    if code == 0 {
        // A folder export has already named every file it wrote.
        if !message.is_empty() {
            println!("{message}");
        }
    } else {
        // The headless export reports on stderr as before; the log keeps a copy.
        log::error!("export failed (code {code}): {message}");
        eprintln!("nixe: {message}");
    }
    std::process::exit(code);
}

/// One note of a folder export: the progress goes to stderr, the written PDF to stdout.
#[cfg(desktop)]
#[tauri::command]
pub(crate) fn report_export_note(
    state: State<'_, AppState>,
    index: usize,
    total: usize,
    name: String,
    written: Option<String>,
    error: Option<String>,
) {
    if !state
        .headless_export
        .load(std::sync::atomic::Ordering::SeqCst)
    {
        return;
    }
    if let Some(error) = &error {
        log::error!("export of {name} failed: {error}");
    }
    // A closed pipe (`nixe export … | head`) must not end the export.
    let _ = writeln!(
        std::io::stderr(),
        "{}",
        cli_export::progress_line(index, total, &name, error.as_deref())
    );
    if let Some(written) = written {
        let _ = writeln!(std::io::stdout(), "{written}");
    }
}

/// Prints the document of the headless export window into `path` (`nixe export --format pdf
/// --out`).
#[cfg(desktop)]
#[tauri::command]
pub(crate) async fn print_export_pdf(
    window: tauri::WebviewWindow,
    path: String,
    page_size: String,
) -> Result<(), CommandError> {
    let headless = &window.state::<AppState>().headless_export;
    if !headless.load(std::sync::atomic::Ordering::SeqCst) {
        return Err("only `nixe export` prints into a file".into());
    }
    if !window.state::<Access>().is_output(Path::new(&path)) {
        return Err("only the file named by `nixe export` is printed into".into());
    }
    // The print needs the main thread, so the wait for it does not run there.
    crate::command_error::blocking(move || {
        pdf_print::print_window(&window, Path::new(&path), &page_size)
            .map_err(|e| format!("{path}: {e}"))
    })
    .await
}

/// Writes an exported file where the user chose (save dialog or `--out`).
#[tauri::command]
pub(crate) fn write_export_file(
    access: State<'_, Access>,
    path: String,
    content: String,
) -> Result<(), CommandError> {
    access.may_export_to(Path::new(&path))?;
    (write_export(Path::new(&path), content.as_bytes()).map_err(|e| format!("{path}: {e}")))
        .map_err(CommandError::from)
}

/// Exports `folder` of a vault as a static website into `out`; the answer is the page count.
/// Runs on the blocking pool (#1647).
#[tauri::command]
pub(crate) async fn export_site(
    access: State<'_, Access>,
    folder: String,
    out: String,
    exclude: Vec<String>,
) -> Result<usize, CommandError> {
    access.folder(Path::new(&folder))?;
    let real_out = access.folder(Path::new(&out))?;
    if real_out.components().any(|c| c.as_os_str() == ".git") {
        return Err("a site is not written into a Git directory".into());
    }
    crate::command_error::blocking(move || {
        let folder = dunce::canonicalize(&folder).map_err(|e| format!("{folder}: {e}"))?;
        let summary = site::export_site(&site::SiteOptions {
            root: vault::find_vault_root(&folder),
            folder,
            out: PathBuf::from(out),
            exclude,
        })?;
        for warning in &summary.warnings {
            log::warn!("site export: {warning}");
        }
        if summary.removed > 0 {
            log::info!(
                "site export: {} stale files of the last export removed",
                summary.removed
            );
        }
        Ok(summary.pages)
    })
    .await
}

pub(crate) fn write_export(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    if let Some(dir) = path.parent().filter(|d| !d.as_os_str().is_empty()) {
        std::fs::create_dir_all(dir)?;
    }
    replace_file(path, bytes)
}

/// Replaces the file the user named for an export. A link at that name is replaced, not followed.
pub(crate) fn replace_file(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    // A device such as `/dev/stdout` (`nixe export --out`) is written to, not replaced.
    #[cfg(unix)]
    if path.starts_with("/dev") || path.starts_with("/proc") {
        return std::fs::write(path, bytes);
    }
    crate::write::write_atomic(path, bytes)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_dir::TestDir;
    use std::fs;

    fn temp_dir(name: &str) -> TestDir {
        TestDir::new(&format!("nixe-test-{name}-"))
    }

    #[test]
    fn export_files_are_written_below_new_folders() {
        let dir = temp_dir("export");
        let file = dir.join("out/deep/note.html");
        write_export(&file, b"<p>x</p>").unwrap();
        assert_eq!(fs::read_to_string(&file).unwrap(), "<p>x</p>");
        write_export(&file, b"y").unwrap();
        assert_eq!(fs::read_to_string(&file).unwrap(), "y");
    }
}
