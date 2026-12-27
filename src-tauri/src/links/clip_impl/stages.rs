//! The stages resolve and source, the writing of the note, and the title of a file. The note
//! stage (`compose`) is in `links/mod.rs`.

use std::path::{Path, PathBuf};

use super::ClipError;
use super::{Draft, Export, Source};
use crate::links::fetch::{self, Fetcher};
use crate::links::note::{self, Note};
use crate::links::url::is_url;
use crate::links::KnownUrls;
use crate::write;

/// What stage [`resolve`] found.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Resolved {
    /// A link note holds the URL already.
    Existing(PathBuf),
    /// No note holds it: the URL, trimmed, goes on to the stage [`source`].
    New(String),
}

/// Stage resolve: checks that `url` is an `http(s)` address and looks it up, normalized, in
/// `known`.
pub fn resolve(
    url: &str,
    known: &KnownUrls,
    warnings: &mut Vec<String>,
) -> Result<Resolved, ClipError> {
    let url = url.trim();
    if !is_url(url) {
        return Err(ClipError::Url(format!(
            "{url}: not an http or https address"
        )));
    }
    if let Some(e) = &known.unreadable {
        warnings.push(format!(
            "{url}: index not readable ({e}); not checked for a saved copy"
        ));
    }
    Ok(match known.find(url) {
        Some(path) => Resolved::Existing(path.to_path_buf()),
        None => Resolved::New(url.to_string()),
    })
}

/// What stage [`source`] got.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Sourced {
    /// The text of the page; `None` without one (an export, a failed fetch).
    pub html: Option<String>,
    /// Why the fetch failed.
    pub fetch_error: Option<String>,
    /// The bookmark of an import.
    pub export: Option<Export>,
    /// The answer was a PDF or an image: it is the page and is stored as it is.
    pub file: Option<SourcedFile>,
    /// The answer was a PDF or an image over [`fetch::MAX_FILE_BYTES`]: not kept.
    pub file_too_large: bool,
}

/// A PDF or an image that a link points to directly.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SourcedFile {
    pub bytes: Vec<u8>,
    /// `pdf`, `png`, `jpg`, `gif`, `webp` or `svg`.
    pub extension: &'static str,
}

/// Stage source: the page of `url` as `source` says. A failed fetch is a result: the reason
/// is in `fetch_error` and the clip goes on without a page.
pub fn source(source: Source, url: &str, fetcher: Fetcher) -> Sourced {
    match source {
        Source::Given(html) => Sourced {
            html: Some(html),
            ..Sourced::default()
        },
        Source::Export(export) => Sourced {
            export: Some(export),
            ..Sourced::default()
        },
        Source::Fetch(export) => match fetcher(url) {
            Ok(page) if fetch::file_extension(page.content_type.as_deref()).is_some() => {
                let extension = fetch::file_extension(page.content_type.as_deref());
                let too_large = page.bytes.len() as u64 > fetch::MAX_FILE_BYTES;
                Sourced {
                    file: extension
                        .filter(|_| !too_large)
                        .map(|extension| SourcedFile {
                            bytes: page.bytes,
                            extension,
                        }),
                    file_too_large: too_large,
                    export,
                    ..Sourced::default()
                }
            }
            Ok(page) => Sourced {
                html: Some(fetch::decode(&page.bytes, page.content_type.as_deref())),
                export,
                ..Sourced::default()
            },
            Err(why) => Sourced {
                fetch_error: Some(why),
                export,
                ..Sourced::default()
            },
        },
    }
}

/// Writes the note of `draft` that names `archive_files`.
pub fn write_note(root: &Path, draft: &Draft, archive_files: &[String]) -> Result<(), ClipError> {
    let text = note::render(&Note {
        url: &draft.url,
        title: &draft.title,
        tags: &draft.tags,
        saved: &draft.saved,
        status: draft.status,
        pinned: draft.pinned,
        description: draft.description.as_deref(),
        image: draft.image.as_deref(),
        favicon: draft.favicon.as_deref(),
        site: Some(&draft.site),
        archive_files,
        archive: draft.reader.as_deref(),
        notes: draft.notes.as_deref(),
    });
    let write_root = write::write_root(Some(root), None, &draft.path).map_err(ClipError::Write)?;
    write::write_text_file(&write_root, &draft.path, &text).map_err(ClipError::Write)
}

/// The last segment of the path of `url` without its extension and percent-decoded; `None`
/// when nothing is left.
pub(super) fn file_title(url: &str) -> Option<String> {
    let rest = url.split_once("://").map_or(url, |(_, r)| r);
    let rest = rest.split(['?', '#']).next().unwrap_or_default();
    let segment = rest.rsplit('/').next().filter(|_| rest.contains('/'))?;
    let decoded = percent_decode(segment);
    let stem = match decoded.rsplit_once('.') {
        Some((stem, extension))
            if !stem.is_empty()
                && !extension.is_empty()
                && extension.len() <= 5
                && extension.chars().all(|c| c.is_ascii_alphanumeric()) =>
        {
            stem
        }
        _ => decoded.as_str(),
    };
    let stem = stem.trim();
    (!stem.is_empty()).then(|| stem.to_string())
}

fn percent_decode(text: &str) -> String {
    let bytes = text.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        let hex = (bytes[i] == b'%')
            .then(|| text.get(i + 1..i + 3))
            .flatten()
            .and_then(|h| u8::from_str_radix(h, 16).ok());
        match hex {
            Some(byte) => {
                out.push(byte);
                i += 3;
            }
            None => {
                out.push(bytes[i]);
                i += 1;
            }
        }
    }
    String::from_utf8_lossy(&out).into_owned()
}
