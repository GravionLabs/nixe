//! Stage archive: the copies of a page next to its note.

use std::path::Path;

use super::{Draft, Sourced, SourcedFile};
use crate::links::archive;
use crate::links::fetch::Fetcher;
use crate::links::follow::archive_dir;
use crate::links::render::{Format, Renderer};
use crate::vault::config::Config;

/// Stage archive: the copies of the page that `links.archive` asks for, next to the note of
/// `draft`; the names are relative to the folder of the note. Only a page has copies (not an
/// export or a failed fetch, nor an empty page). A copy that cannot be made is a warning,
/// never a failed clip.
pub fn archive_page(
    root: &Path,
    draft: &Draft,
    sourced: &Sourced,
    fetcher: Fetcher,
    renderer: Option<&dyn Renderer>,
    warnings: &mut Vec<String>,
) -> Vec<String> {
    if let Some(file) = &sourced.file {
        // The file is the page: it is stored without `links.archive`.
        return archive_file(root, &draft.path, &draft.url, file, warnings);
    }
    let Some(html) = sourced.html.as_deref().filter(|h| !h.is_empty()) else {
        return Vec::new();
    };
    let mut files = archive_html(root, &draft.path, &draft.url, html, fetcher, warnings);
    files.extend(archive_rendered(
        root,
        &draft.path,
        &draft.url,
        renderer,
        warnings,
    ));
    files
}

/// Stores a PDF or an image next to the note: `<stem>.pdf` or `<stem>.file.<extension>`.
/// A file that cannot be written is a warning, never a failed clip.
fn archive_file(
    root: &Path,
    note_path: &Path,
    url: &str,
    file: &SourcedFile,
    warnings: &mut Vec<String>,
) -> Vec<String> {
    let result = (|| -> Result<String, String> {
        let stem = note_path
            .file_stem()
            .and_then(|s| s.to_str())
            .ok_or("the note has no name")?;
        let name = if file.extension == "pdf" {
            format!("{stem}.pdf")
        } else {
            format!("{stem}.file.{}", file.extension)
        };
        let dir = archive_dir(root, note_path)?;
        write_archive_bytes(root, &dir.join(&name), &file.bytes)?;
        Ok(format!("{}/{name}", archive::ARCHIVE_DIR))
    })();
    match result {
        Ok(file) => vec![file],
        Err(why) => {
            warnings.push(format!("{url}: {why}; saved without the file"));
            Vec::new()
        }
    }
}

/// Writes the HTML copy of the page next to the note when `links.archive` asks for it and
/// returns the file names for the frontmatter (relative to the folder of the note). A copy
/// that cannot be made is a warning, never a failed clip.
fn archive_html(
    root: &Path,
    note_path: &Path,
    url: &str,
    html: &str,
    fetcher: Fetcher,
    warnings: &mut Vec<String>,
) -> Vec<String> {
    if !Config::load(root)
        .links_archive()
        .iter()
        .any(|k| k == archive::HTML)
    {
        return Vec::new();
    }
    let result = (|| -> Result<String, String> {
        let page = archive::inline_page(html, url, fetcher)?;
        let name = format!(
            "{}.html",
            note_path
                .file_stem()
                .and_then(|s| s.to_str())
                .ok_or("the note has no name")?
        );
        // The folder is not synced: the ignore entry comes before the first file.
        let archive_dir = archive_dir(root, note_path)?;
        write_archive_file(root, &archive_dir.join(&name), &page)?;
        Ok(format!("{}/{name}", archive::ARCHIVE_DIR))
    })();
    match result {
        Ok(file) => vec![file],
        Err(why) => {
            warnings.push(format!("{url}: {why}; saved without the HTML archive"));
            Vec::new()
        }
    }
}

/// The screenshot and the PDF of the page next to the note when `links.archive` asks for
/// them; the names are relative to the folder of the note. A format that cannot be made is a
/// warning (and a log line), never a failed clip.
fn archive_rendered(
    root: &Path,
    note_path: &Path,
    url: &str,
    renderer: Option<&dyn Renderer>,
    warnings: &mut Vec<String>,
) -> Vec<String> {
    let formats: Vec<Format> = Config::load(root)
        .links_archive()
        .iter()
        .filter_map(|k| Format::from_setting(k))
        .collect();
    if formats.is_empty() {
        return Vec::new();
    }
    let names = formats
        .iter()
        .map(|f| f.name())
        .collect::<Vec<_>>()
        .join(" and ");
    let Some(renderer) = renderer else {
        warnings.push(format!(
            "{url}: the {names} archive is made by the desktop app only; skipped"
        ));
        return Vec::new();
    };
    let Some(stem) = note_path.file_stem().and_then(|s| s.to_str()) else {
        return Vec::new();
    };
    let dir = match archive_dir(root, note_path) {
        Ok(dir) => dir,
        Err(why) => {
            warnings.push(format!("{url}: {why}; saved without the {names} archive"));
            return Vec::new();
        }
    };
    let mut files = Vec::new();
    for (format, result) in renderer.render(url, &formats, false).files {
        let name = format!("{stem}.{}", format.extension());
        let written = result
            .map_err(|e| e.to_string())
            .and_then(|bytes| write_archive_bytes(root, &dir.join(&name), &bytes));
        match written {
            Ok(()) => files.push(format!("{}/{name}", archive::ARCHIVE_DIR)),
            Err(why) => {
                log::warn!("{url}: {} archive skipped: {why}", format.name());
                warnings.push(format!(
                    "{url}: {why}; saved without the {} archive",
                    format.name()
                ));
            }
        }
    }
    files
}

pub(in crate::links) fn write_archive_bytes(
    root: &Path,
    path: &Path,
    bytes: &[u8],
) -> Result<(), String> {
    // Synced before the rename: it may replace the only copy of a page.
    crate::write::write_in_root(root, path, bytes).map_err(|e| format!("{}: {e}", path.display()))
}

/// A temp file and a rename, like the notes: no half file.
fn write_archive_file(root: &Path, path: &Path, text: &str) -> Result<(), String> {
    write_archive_bytes(root, path, text.as_bytes())
}
