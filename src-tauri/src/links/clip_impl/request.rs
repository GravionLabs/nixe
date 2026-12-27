//! What a clip is asked for and what it answers.

use std::fmt;
use std::path::PathBuf;

use serde::Serialize;

/// Where the page of a clip comes from (stage [`source`](super::source)).
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Source {
    /// The page as the caller has it (a browser rendered it, `--html`): nothing is fetched.
    Given(String),
    /// A bookmark of an export, saved without a fetch: the title and the description come
    /// from the export, the note has no `## Archive` and no archive files.
    Export(Export),
    /// The page is fetched. A page that cannot be fetched still gives a note, titled with
    /// the URL, and the reason comes back as [`ClipResult::fetch_error`]. `Some` is the
    /// bookmark an import with `--fetch` falls back to: its description fills in for one the
    /// page lacks, and its title stands in for the URL when the fetch fails.
    Fetch(Option<Export>),
}

impl Default for Source {
    fn default() -> Self {
        Source::Fetch(None)
    }
}

/// What an export says about a bookmark besides its URL.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Export {
    pub title: Option<String>,
    pub description: Option<String>,
}

#[derive(Debug, Clone, Default)]
pub struct ClipRequest {
    pub url: String,
    /// Default: the page is fetched.
    pub source: Source,
    /// Wins over every title of the page.
    pub title: Option<String>,
    pub tags: Vec<String>,
    /// Vault-relative; without it the role `links` of `.nixe/config.json`, else [`DEFAULT_FOLDER`](crate::links::DEFAULT_FOLDER).
    pub folder: Option<String>,
    /// `saved` of the note (an import keeps the date of the export); default: now.
    pub saved: Option<String>,
    /// `unread` (default) or `read`.
    pub status: Option<String>,
    /// `pinned: true` in the frontmatter (a starred entry of an export).
    pub pinned: bool,
    /// The description the user typed. The note takes it, else the one of the page, else the
    /// one of the export.
    pub description: Option<String>,
    /// The text under `## Notes` (an import keeps the note of the export).
    pub note: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct ClipResult {
    pub path: PathBuf,
    pub created: bool,
    /// Things that went less well than asked, for example a page without readable content.
    #[serde(skip)]
    pub warnings: Vec<String>,
    /// Why the page could not be fetched; the note then holds the URL and no reader text.
    #[serde(skip)]
    pub fetch_error: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ClipError {
    /// Not an `http(s)` address.
    Url(String),
    /// The folder leaves the vault or the note cannot be written.
    Write(String),
}

impl fmt::Display for ClipError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            ClipError::Url(m) | ClipError::Write(m) => f.write_str(m),
        }
    }
}

impl std::error::Error for ClipError {}
