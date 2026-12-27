//! The clip of the app: the note at once, the archive copies deferred to its queue.

use std::path::{Path, PathBuf};

use chrono::{DateTime, FixedOffset};
use serde::Serialize;

use super::run::{start, Started};
use super::{compose, write_note, ClipError, ClipRequest, ClipResult};
use crate::links::fetch::Fetcher;
use crate::links::KnownUrls;
use crate::vault::config::Config;

/// What saving a link in the app did (the capture window and the New Link dialog).
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LinkSaved {
    /// The note, below the root as the caller gave it.
    pub path: String,
    /// False when a link note of the URL existed already.
    pub created: bool,
    /// The first thing that went less well than asked.
    pub warning: Option<String>,
    /// Why the page could not be fetched; the note then holds the URL and no reader text.
    pub fetch_error: Option<String>,
    /// The copies of `links.archive` are made in the background (`links::queue`).
    pub archiving: bool,
}

/// The archive copies of a note that [`save_link`] wrote without them: the queue of the app
/// makes them later (`links::queue`).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Deferred {
    /// Canonical.
    pub root: PathBuf,
    /// Below `root`, with `/`.
    pub note: String,
    /// Normalized, as the note stores it.
    pub url: String,
    /// The formats of `links.archive` (`html`, `screenshot`, `pdf`).
    pub formats: Vec<String>,
    /// The page as the clip fetched it, so the HTML copy does not fetch it again.
    pub html: Option<String>,
    /// The fetched page gave no reader text: the queue makes it from the rendered page
    /// (#928).
    pub reader: bool,
}

/// The clip of the app: the stages resolve, source and note, and the note is written at once
/// without archive files. The copies that `links.archive` asks for come back as [`Deferred`]
/// for the queue of the app. A page that cannot be fetched still becomes a note, titled with
/// the URL (or the title of the request), and the failure comes back with the result; it has
/// no copies.
pub fn save_link(
    root: &Path,
    app_data: &Path,
    request: ClipRequest,
    now: &DateTime<FixedOffset>,
    fetcher: Fetcher,
) -> Result<(LinkSaved, Option<Deferred>), ClipError> {
    let known = KnownUrls::load(root, app_data);
    let mut warnings = Vec::new();
    let (result, deferred) = match start(root, &known, &request, fetcher, &mut warnings)? {
        Started::Existing(path) => (
            ClipResult {
                path,
                created: false,
                warnings,
                fetch_error: None,
            },
            None,
        ),
        Started::New(page) => {
            let page = *page;
            let draft = compose(
                &page.root,
                &request,
                &page.given,
                &page.url,
                &page.meta,
                &page.sourced,
                now,
                &mut warnings,
            )?;
            write_note(&page.root, &draft, &[])?;
            let formats = Config::load(&page.root).links_archive();
            // Only a page has copies (not a failed fetch, nor an empty page).
            let html = page.sourced.html.filter(|h| !h.is_empty());
            // A fetched page without reader text may have its article made by scripts.
            let reader = draft.reader.is_none() && page.sourced.file.is_none();
            let deferred = match (html, formats.is_empty() && !reader) {
                (Some(html), false) => Some(Deferred {
                    note: draft
                        .path
                        .strip_prefix(&page.root)
                        .map(|rel| rel.to_string_lossy().replace('\\', "/"))
                        .map_err(|_| ClipError::Write("the note is outside the vault".into()))?,
                    root: page.root,
                    url: draft.url.clone(),
                    formats,
                    html: Some(html),
                    reader,
                }),
                _ => None,
            };
            (
                ClipResult {
                    path: draft.path,
                    created: true,
                    warnings,
                    fetch_error: page.sourced.fetch_error,
                },
                deferred,
            )
        }
    };
    // The note is found below the canonical root; the app knows the vault by its own path.
    let path = dunce::canonicalize(root)
        .ok()
        .and_then(|c| result.path.strip_prefix(c).ok().map(|rel| root.join(rel)))
        .unwrap_or(result.path);
    let saved = LinkSaved {
        path: crate::path_to_string(&path),
        created: result.created,
        warning: result
            .fetch_error
            .clone()
            .or_else(|| result.warnings.into_iter().next()),
        fetch_error: result.fetch_error,
        // Only the formats of `links.archive` are shown as work in progress.
        archiving: deferred.as_ref().is_some_and(|d| !d.formats.is_empty()),
    };
    Ok((saved, deferred))
}
