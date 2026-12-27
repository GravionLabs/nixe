//! Runs the stages of a clip in order: [`clip_with`] and [`clip`].

use std::path::{Path, PathBuf};

use chrono::{DateTime, FixedOffset};

use super::{
    archive_page, compose, resolve, source, write_note, ClipError, ClipRequest, ClipResult,
    Resolved, Sourced,
};
use crate::links::fetch::Fetcher;
use crate::links::note::{self, Metadata};
use crate::links::render::Renderer;
use crate::links::url::{self, is_url};
use crate::links::KnownUrls;

/// A clip after the stages resolve and source.
pub(super) enum Started {
    Existing(PathBuf),
    New(Box<NewPage>),
}

/// The page of a new note and what the note stage needs besides it.
pub(super) struct NewPage {
    /// Canonical.
    pub(super) root: PathBuf,
    pub(super) given: String,
    /// Normalized: the canonical address of the page, else the given one.
    pub(super) url: String,
    pub(super) meta: Metadata,
    pub(super) sourced: Sourced,
}

/// The stages resolve and source, and the lookup of the canonical address of the page.
pub(super) fn start(
    root: &Path,
    known: &KnownUrls,
    req: &ClipRequest,
    fetcher: Fetcher,
    warnings: &mut Vec<String>,
) -> Result<Started, ClipError> {
    let given = match resolve(&req.url, known, warnings)? {
        Resolved::Existing(path) => return Ok(Started::Existing(path)),
        Resolved::New(given) => given,
    };
    let root = dunce::canonicalize(root)
        .map_err(|e| ClipError::Write(format!("{}: {e}", root.display())))?;
    let sourced = source(req.source.clone(), &given, fetcher);
    let meta = note::extract_metadata(sourced.html.as_deref().unwrap_or_default());
    // The canonical address replaces the given one only when it is an absolute http(s) URL.
    let url = meta
        .canonical
        .as_deref()
        .filter(|c| is_url(c))
        .unwrap_or(&given);
    // The page may name another address than the one given: look again under that one.
    if url != given {
        if let Some(path) = known.find(url) {
            return Ok(Started::Existing(path.to_path_buf()));
        }
    }
    Ok(Started::New(Box::new(NewPage {
        url: url::normalize(url),
        root,
        given,
        meta,
        sourced,
    })))
}

/// The stages note and archive, then the note is written and added to `known`.
fn finish(
    page: NewPage,
    req: &ClipRequest,
    known: &mut KnownUrls,
    now: &DateTime<FixedOffset>,
    fetcher: Fetcher,
    renderer: Option<&dyn Renderer>,
    mut warnings: Vec<String>,
) -> Result<ClipResult, ClipError> {
    let draft = compose(
        &page.root,
        req,
        &page.given,
        &page.url,
        &page.meta,
        &page.sourced,
        now,
        &mut warnings,
    )?;
    let files = archive_page(
        &page.root,
        &draft,
        &page.sourced,
        fetcher,
        renderer,
        &mut warnings,
    );
    write_note(&page.root, &draft, &files)?;
    known.add(&draft.url, draft.path.clone());
    Ok(ClipResult {
        path: draft.path,
        created: true,
        warnings,
        fetch_error: page.sourced.fetch_error,
    })
}

/// Saves the page of `req.url` as a link note below `root`: the stages resolve, source,
/// note and archive. A URL that a note of `known` holds already (after [`url::normalize`],
/// also the canonical address of the page) gives that note instead of a second one. A page
/// that cannot be fetched still gives a note; the result carries `fetch_error`. Without a
/// renderer (the CLI) a `screenshot` or `pdf` archive is skipped with a warning.
pub fn clip_with(
    root: &Path,
    known: &mut KnownUrls,
    req: ClipRequest,
    now: &DateTime<FixedOffset>,
    fetcher: Fetcher,
    renderer: Option<&dyn Renderer>,
) -> Result<ClipResult, ClipError> {
    let mut warnings = Vec::new();
    match start(root, known, &req, fetcher, &mut warnings)? {
        Started::Existing(path) => Ok(ClipResult {
            path,
            created: false,
            warnings,
            fetch_error: None,
        }),
        Started::New(page) => finish(*page, &req, known, now, fetcher, renderer, warnings),
    }
}

/// The clip of `nixe clip`, the MCP tool `clip_link` and the browser host, now and without a
/// renderer: a page that cannot be fetched is refused with its reason and nothing is
/// written. `app_data` holds the index the lookup goes through.
pub fn clip(
    root: &Path,
    app_data: &Path,
    req: ClipRequest,
    fetcher: Fetcher,
) -> Result<ClipResult, String> {
    let mut known = KnownUrls::load(root, app_data);
    let mut warnings = Vec::new();
    match start(root, &known, &req, fetcher, &mut warnings).map_err(|e| e.to_string())? {
        Started::Existing(path) => Ok(ClipResult {
            path,
            created: false,
            warnings,
            fetch_error: None,
        }),
        Started::New(page) => {
            if let Some(why) = page.sourced.fetch_error {
                return Err(why);
            }
            let now = chrono::Local::now().fixed_offset();
            finish(*page, &req, &mut known, &now, fetcher, None, warnings)
                .map_err(|e| e.to_string())
        }
    }
}
