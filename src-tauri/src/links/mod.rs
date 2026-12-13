//! Link notes (`type: link`, see `docs/links.md`): saving a web page as a note (`nixe clip`,
//! `links::clip`: a URL and optionally its rendered HTML become a note in the vault) and the
//! opt-in dead link check. Clipping a page needs the network and a renderer, so it is desktop
//! only; the note itself (`note`), the lookup of saved URLs ([`KnownUrls`]) and the share queue
//! of iOS (`share`) build on every platform.

#[cfg(desktop)]
pub mod archive;
#[cfg(desktop)]
pub mod batch;
pub mod cards;
#[cfg(desktop)]
pub mod collections;
pub mod dead;
pub mod export;
// The HTTP client builds on every platform: iOS fetches a shared link (`share`).
pub mod fetch;
#[cfg(desktop)]
pub mod import;
#[cfg(desktop)]
pub mod manage;
// Mobile writes link notes without a page (`share`): the metadata and reader text stay unused.
#[cfg_attr(
    not(desktop),
    expect(dead_code, reason = "mobile writes link notes without a page")
)]
pub mod note;
#[cfg(desktop)]
pub mod queue;
#[cfg(desktop)]
pub mod render;
// Only the iOS app reads the share queue; the desktop builds it for its tests.
#[cfg_attr(
    desktop,
    expect(dead_code, reason = "only the iOS app reads the share queue")
)]
pub mod share;
pub mod url;

use std::collections::HashMap;
use std::path::{Path, PathBuf};

use crate::index::{self, read};

/// The folder next to the link notes that holds the archive files.
pub const ARCHIVE_DIR: &str = ".archive";

/// The folder of the link notes until the role `links` of `.nixe/config.json` names one (#504).
pub const DEFAULT_FOLDER: &str = "Links";

/// Ignores the `.archive/` folders below the folder `from` at the places they get when its
/// content moves to `to` (both relative to the vault). Call it before the checkpoint of the
/// operation: a line in the operation commit would go again with its Undo, and Git would then
/// commit the archive files, which stay on disk.
pub fn ignore_moved_archives(root: &Path, from: &str, to: &str) -> Result<(), String> {
    let mut folders = vec![String::new()];
    while let Some(below) = folders.pop() {
        let dir = root.join(from).join(&below);
        // No folder (a file moves, or nothing is there): no archive moves.
        let Ok(entries) = std::fs::read_dir(&dir) else {
            continue;
        };
        for entry in entries {
            let entry = entry.map_err(|e| format!("{}: {e}", dir.display()))?;
            // Links are not followed.
            if !entry.file_type().is_ok_and(|kind| kind.is_dir()) {
                continue;
            }
            let name = entry.file_name().to_string_lossy().into_owned();
            let inner = if below.is_empty() {
                name.clone()
            } else {
                format!("{below}/{name}")
            };
            if name != ARCHIVE_DIR {
                folders.push(inner);
            } else if std::fs::read_dir(entry.path()).is_ok_and(|mut files| files.next().is_some())
            {
                let moved = Path::new(to).join(&inner);
                crate::git::gitignore_ensure(root, &moved.to_string_lossy().replace('\\', "/"))?;
            }
        }
    }
    Ok(())
}

/// The URLs of the link notes of a vault, normalized ([`url::normalize`]), with their notes.
/// Read from the index once (one open and one scan) and handed to every clip of a run; a
/// clip adds the note it creates, so a second entry of an import with the same URL finds it.
#[derive(Debug, Clone, Default)]
pub struct KnownUrls {
    notes: HashMap<String, PathBuf>,
    /// Why the index could not be read: every clip then says that it did not check.
    unreadable: Option<String>,
}

impl KnownUrls {
    /// Scans the index of `root` (in `app_data`) and reads its link notes. An index that
    /// cannot be read is no reason to refuse a clip: it only costs a warning per clip.
    pub fn load(root: &Path, app_data: &Path) -> KnownUrls {
        let root = dunce::canonicalize(root).unwrap_or_else(|_| root.to_path_buf());
        let read = (|| {
            let mut conn = index::open(&index::index_path(app_data, &root))?;
            index::scan(&mut conn, &root, |_| {})?;
            read::link_note_urls(&conn)
        })();
        match read {
            Ok(urls) => {
                let mut known = KnownUrls::default();
                // Sorted by path: of two notes with one URL the first one is found.
                for (path, u) in urls {
                    known.add(&u, root.join(path));
                }
                known
            }
            Err(e) => KnownUrls {
                notes: HashMap::new(),
                unreadable: Some(e.to_string()),
            },
        }
    }

    /// The note (absolute path) that holds `url` in any spelling of the normal form.
    pub fn find(&self, url: &str) -> Option<&Path> {
        self.notes.get(&url::normalize(url)).map(PathBuf::as_path)
    }

    /// Records the note of `url`; a URL known already keeps its note.
    pub fn add(&mut self, url: &str, path: PathBuf) {
        self.notes.entry(url::normalize(url)).or_insert(path);
    }
}

/// `name` in `dir`, or with ` 2`, ` 3`, … before `.md` when a note of that name exists.
pub(crate) fn free_path(dir: &Path, name: &str) -> PathBuf {
    let path = dir.join(name);
    if !path.exists() {
        return path;
    }
    let stem = name.strip_suffix(".md").unwrap_or(name);
    (2..)
        .map(|n| dir.join(format!("{stem} {n}.md")))
        .find(|p| !p.exists())
        .unwrap_or(path)
}

/// The host of an `http(s)` URL, without port, user info and a leading `www.`.
pub(crate) fn host_of(url: &str) -> String {
    let rest = url.split_once("://").map_or(url, |(_, r)| r);
    let authority = rest.split(['/', '?', '#']).next().unwrap_or_default();
    let host = authority.rsplit('@').next().unwrap_or_default();
    let host = host.split(':').next().unwrap_or_default();
    host.strip_prefix("www.").unwrap_or(host).to_string()
}

/// The clip code lives in one module so that a single `cfg` keeps it off mobile.
///
/// A clip runs in stages (`docs/links.md`, "Clip stages"): [`resolve`] checks the URL and finds
/// the note that holds it already in [`KnownUrls`], [`source`] gets the page (given, from an
/// export or fetched; a failed fetch is data, not an error), [`compose`] makes the note from the
/// metadata and the reader text, [`archive_page`] stores the copies of `links.archive`, and
/// [`write_note`] writes the note with their names. [`clip_with`] runs them in that order.
#[cfg(desktop)]
mod clip_impl {
    use std::fmt;
    use std::path::{Path, PathBuf};

    use chrono::{DateTime, FixedOffset};
    use serde::Serialize;

    use super::archive;
    use super::fetch::{self, Fetcher};
    use super::note::{self, Metadata, Note};
    use super::render::{Format, Renderer};
    use super::url;
    use super::url::is_url;
    use super::{free_path, host_of, KnownUrls};
    use crate::vault::config::Config;
    use crate::{cli_write, write};

    use super::DEFAULT_FOLDER;

    /// Where the page of a clip comes from (stage [`source`]).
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
        /// Vault-relative; without it the role `links` of `.nixe/config.json`, else [`DEFAULT_FOLDER`].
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

    /// The note before it is written: every value of its frontmatter and body except the
    /// archive files, and the path it gets.
    #[derive(Debug, Clone, PartialEq, Eq)]
    pub struct Draft {
        pub path: PathBuf,
        /// Normalized.
        pub url: String,
        pub title: String,
        pub tags: Vec<String>,
        pub saved: String,
        pub status: &'static str,
        pub pinned: bool,
        pub description: Option<String>,
        pub image: Option<String>,
        pub favicon: Option<String>,
        pub site: String,
        /// The reader text under `## Archive`.
        pub reader: Option<String>,
        pub notes: Option<String>,
    }

    /// Stage note: the note of the page from its metadata and reader text and the request, in
    /// the folder it asks for (below the canonical `root`) under a free name. `given` is the URL
    /// as the stage [`resolve`] passed it, `url` the normalized one the note stores.
    #[expect(
        clippy::too_many_arguments,
        reason = "the metadata, the reader text and the request of one note"
    )]
    pub fn compose(
        root: &Path,
        req: &ClipRequest,
        given: &str,
        url: &str,
        meta: &Metadata,
        sourced: &Sourced,
        now: &DateTime<FixedOffset>,
        warnings: &mut Vec<String>,
    ) -> Result<Draft, ClipError> {
        let host = host_of(url);
        // Without a page: the title of the export, else (a failed fetch) the URL.
        let stand_in = match &sourced.export {
            Some(export) if sourced.html.is_none() => export.title.as_deref(),
            None if sourced.fetch_error.is_some() => Some(given),
            _ => None,
        };
        // A PDF or an image has no title of its own: its file name in the URL is the title.
        let file_name = (sourced.file.is_some() || sourced.file_too_large)
            .then(|| file_title(given))
            .flatten();
        if sourced.file_too_large {
            warnings.push(format!(
                "{url}: the file is larger than {} MiB; saved without it",
                fetch::MAX_FILE_BYTES / (1024 * 1024)
            ));
        }
        let title = [
            req.title.as_deref(),
            meta.og_title.as_deref(),
            meta.title.as_deref(),
            stand_in,
            file_name.as_deref(),
        ]
        .into_iter()
        .flatten()
        .map(|t| t.split_whitespace().collect::<Vec<_>>().join(" "))
        .find(|t| !t.is_empty())
        .unwrap_or_else(|| host.clone());
        let reader = match sourced.html.as_deref() {
            // A file is the page and has no reader text: an empty `## Archive`.
            None if sourced.file.is_some() => Some(String::new()),
            // An export or a failed fetch: no page, no reader text, nothing to warn about.
            None => None,
            Some(html) => match note::reader_markdown(html, url) {
                Ok(text) => Some(text),
                Err(why) => {
                    warnings.push(format!("{url}: {why}; saved without ## Archive"));
                    None
                }
            },
        };
        let tags: Vec<String> = req
            .tags
            .iter()
            .map(|t| t.trim().trim_start_matches('#').trim().to_string())
            .filter(|t| !t.is_empty())
            .fold(Vec::new(), |mut all, t| {
                if !all.contains(&t) {
                    all.push(t);
                }
                all
            });
        // Typed by the user, else the page, else the export.
        let description = req
            .description
            .clone()
            .or_else(|| meta.description.clone())
            .or_else(|| sourced.export.as_ref().and_then(|e| e.description.clone()));
        // A role outside the vault is ignored with the warning of `Config` (#439).
        let role = Config::load(root).links_folder();
        let folder = req
            .folder
            .as_deref()
            .or(role.as_deref())
            .unwrap_or(DEFAULT_FOLDER);
        let dir = cli_write::folder_path(root, folder).map_err(|e| match e {
            crate::cli::CliError::Usage(m) | crate::cli::CliError::Failed(m) => ClipError::Write(m),
        })?;
        Ok(Draft {
            path: free_path(&dir, &note::file_name(&title, &host)),
            url: url.to_string(),
            tags,
            saved: req
                .saved
                .clone()
                .unwrap_or_else(|| now.format("%Y-%m-%dT%H:%M:%S%:z").to_string()),
            status: if req.status.as_deref() == Some("read") {
                "read"
            } else {
                "unread"
            },
            pinned: req.pinned,
            description,
            image: meta.image.clone(),
            // Seen from the address as given: the normal form drops the slash of a folder.
            favicon: meta
                .favicon
                .as_deref()
                .and_then(|href| url::resolve(given, href)),
            site: meta.site_name.clone().unwrap_or_else(|| host.clone()),
            title,
            reader,
            notes: req.note.clone(),
        })
    }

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

    /// Writes the note of `draft` that names `archive_files`.
    pub fn write_note(
        root: &Path,
        draft: &Draft,
        archive_files: &[String],
    ) -> Result<(), ClipError> {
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
        let write_root =
            write::write_root(Some(root), None, &draft.path).map_err(ClipError::Write)?;
        write::write_text_file(&write_root, &draft.path, &text).map_err(ClipError::Write)
    }

    /// A clip after the stages resolve and source.
    enum Started {
        Existing(PathBuf),
        New(Box<NewPage>),
    }

    /// The page of a new note and what the note stage needs besides it.
    struct NewPage {
        /// Canonical.
        root: PathBuf,
        given: String,
        /// Normalized: the canonical address of the page, else the given one.
        url: String,
        meta: Metadata,
        sourced: Sourced,
    }

    /// The stages resolve and source, and the lookup of the canonical address of the page.
    fn start(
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
                            .map_err(|_| {
                                ClipError::Write("the note is outside the vault".into())
                            })?,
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
            write_archive_bytes(&dir.join(&name), &file.bytes)?;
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

    /// The last segment of the path of `url` without its extension and percent-decoded; `None`
    /// when nothing is left.
    fn file_title(url: &str) -> Option<String> {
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
            write_archive_file(&archive_dir.join(&name), &page)?;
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
                .and_then(|bytes| write_archive_bytes(&dir.join(&name), &bytes));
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

    /// The archive folder next to the note, created, and ignored by Git before the first file.
    pub(super) fn archive_dir(root: &Path, note_path: &Path) -> Result<PathBuf, String> {
        let dir = note_path.parent().ok_or("the note has no folder")?;
        let archive_dir = dir.join(archive::ARCHIVE_DIR);
        let rel = archive_dir
            .strip_prefix(root)
            .map_err(|_| "the archive folder is outside the vault".to_string())?;
        let rel = rel.to_string_lossy().replace('\\', "/");
        crate::git::gitignore_ensure(root, &rel)?;
        std::fs::create_dir_all(&archive_dir).map_err(|e| format!("{rel}: {e}"))?;
        Ok(archive_dir)
    }

    pub(super) fn write_archive_bytes(path: &Path, bytes: &[u8]) -> Result<(), String> {
        use std::io::Write;
        let tmp = path.with_extension("nixe-tmp");
        std::fs::File::create(&tmp)
            .and_then(|mut file| {
                file.write_all(bytes)?;
                // On disk before the rename: it may replace the only copy of a page.
                file.sync_all()
            })
            .and_then(|()| std::fs::rename(&tmp, path))
            .map_err(|e| {
                let _ = std::fs::remove_file(&tmp);
                format!("{}: {e}", path.display())
            })
    }

    /// A temp file and a rename, like the notes: no half file.
    fn write_archive_file(path: &Path, text: &str) -> Result<(), String> {
        let tmp = path.with_extension("html.nixe-tmp");
        std::fs::write(&tmp, text)
            .and_then(|()| std::fs::rename(&tmp, path))
            .map_err(|e| {
                let _ = std::fs::remove_file(&tmp);
                format!("{}: {e}", path.display())
            })
    }

    #[cfg(test)]
    mod tests {
        use super::*;
        use crate::links::fetch::Page;
        use crate::test_dir::TestDir;
        use chrono::TimeZone;

        fn at() -> DateTime<FixedOffset> {
            FixedOffset::east_opt(3600)
                .unwrap()
                .with_ymd_and_hms(2026, 11, 20, 9, 30, 0)
                .unwrap()
        }

        fn tmp(name: &str) -> TestDir {
            TestDir::nested(&format!("nixe-clip-{name}-"), "vault")
        }

        fn data(root: &Path) -> PathBuf {
            root.with_extension("data")
        }

        fn fixture(name: &str) -> Vec<u8> {
            std::fs::read(
                Path::new(env!("CARGO_MANIFEST_DIR"))
                    .join("../fixtures/web")
                    .join(name),
            )
            .unwrap()
        }

        /// A fetch that answers with a saved page and counts nothing: the network stays out.
        fn serve(name: &'static str) -> impl Fn(&str) -> Result<Page, String> {
            move |_| {
                Ok(Page {
                    bytes: fixture(name),
                    content_type: Some("text/html".into()),
                })
            }
        }

        /// [`clip_with`] with the link notes of the index read now, as a single clip does.
        fn clip_now(
            root: &Path,
            req: ClipRequest,
            now: &DateTime<FixedOffset>,
            fetcher: Fetcher,
        ) -> Result<ClipResult, ClipError> {
            clip_with(
                root,
                &mut KnownUrls::load(root, &data(root)),
                req,
                now,
                fetcher,
                None,
            )
        }

        fn no_network(url: &str) -> Result<Page, String> {
            panic!("fetched {url}")
        }

        fn request(url: &str) -> ClipRequest {
            ClipRequest {
                url: url.into(),
                ..ClipRequest::default()
            }
        }

        #[test]
        fn clips_an_article() {
            let root = tmp("article");
            let mut req = request("https://example.com/articles/vault-first?utm=1");
            req.tags = vec![
                "#reading".into(),
                "reading".into(),
                " ".into(),
                "web".into(),
            ];
            let r = clip_now(&root, req, &at(), &serve("article.html")).unwrap();
            assert!(r.created);
            assert!(r.warnings.is_empty(), "{:?}", r.warnings);
            assert_eq!(r.path, root.join("Links/Keeping notes as plain files.md"));
            let text = std::fs::read_to_string(&r.path).unwrap();
            assert!(text.starts_with(
            "---\ntype: link\nurl: https://example.com/articles/vault-first\n\
             title: Keeping notes as plain files\ntags:\n  - reading\n  - web\n\
             saved: 2026-11-20T09:30:00+01:00\nstatus: unread\n\
             description: A short article about keeping notes as plain files & folders.\n\
             image: https://example.com/images/vault-first.png\nsite: Example Site\n---\n\n\
             > A short article about keeping notes as plain files & folders.\n\n## Notes\n\n## Archive\n\n"
        ), "{text}");
            assert!(text.contains("Plain files outlive every application."));
            assert!(text.contains("[backup story](https://example.com/backup)"));
            assert!(!text.contains("Copyright Example Site"));
            // The note is a valid link note for the rest of the app.
            let (fm, _) = text[4..].split_once("\n---\n").unwrap();
            let yaml: serde_yaml_ng::Value = serde_yaml_ng::from_str(fm).unwrap();
            assert_eq!(yaml["type"], "link");
        }

        #[test]
        fn the_favicon_is_stored_as_an_absolute_web_address() {
            let root = tmp("favicon");
            let favicon = |url: &str, head: &str| {
                let mut req = request(url);
                req.source = Source::Given(format!("<head><title>T</title>{head}</head>"));
                let r = clip_now(&root, req, &at(), &no_network).unwrap();
                std::fs::read_to_string(&r.path)
                    .unwrap()
                    .lines()
                    .find_map(|l| l.strip_prefix("favicon: ").map(str::to_string))
            };
            assert_eq!(
                favicon(
                    "https://example.com/blog/",
                    "<link rel=icon href='icon.png'>"
                )
                .as_deref(),
                Some("https://example.com/blog/icon.png")
            );
            assert_eq!(
                favicon(
                    "https://example.com/b",
                    "<link rel=icon href='//cdn.example.com/i.ico'>"
                )
                .as_deref(),
                Some("https://cdn.example.com/i.ico")
            );
            // Nothing declared, or no web address: the key is left out.
            assert_eq!(favicon("https://example.com/c", ""), None);
            assert_eq!(
                favicon(
                    "https://example.com/d",
                    "<link rel=icon href='data:image/png;base64,AA=='>"
                ),
                None
            );
        }

        #[test]
        fn given_html_skips_the_fetch_and_the_title_wins() {
            let root = tmp("given");
            let mut req = request("https://example.com/a");
            req.source = Source::Given(String::from_utf8(fixture("article.html")).unwrap());
            req.title = Some("My title".into());
            req.folder = Some("Links/Reading".into());
            let r = clip_now(&root, req, &at(), &no_network).unwrap();
            assert_eq!(r.path, root.join("Links/Reading/My title.md"));
            assert!(std::fs::read_to_string(&r.path)
                .unwrap()
                .contains("title: My title\n"));
        }

        #[test]
        fn a_page_without_an_article_is_saved_with_a_warning() {
            let root = tmp("none");
            let r = clip_now(
                &root,
                request("https://example.net/app"),
                &at(),
                &serve("no-article.html"),
            )
            .unwrap();
            assert_eq!(r.warnings.len(), 1, "{:?}", r.warnings);
            assert!(r.warnings[0].contains("Archive"));
            let text = std::fs::read_to_string(&r.path).unwrap();
            assert!(!text.contains("## Archive"));
            assert!(text.contains("title: Dashboard\n"));
            assert!(text.contains("> Only a meta description here.\n"));
            assert!(text.contains("site: example.net\n"));
        }

        #[test]
        fn a_page_in_latin1_is_decoded() {
            let root = tmp("latin1");
            let r = clip_now(
                &root,
                request("https://example.de/"),
                &at(),
                &serve("latin1.html"),
            )
            .unwrap();
            let text = std::fs::read_to_string(&r.path).unwrap();
            assert_eq!(r.path.file_name().unwrap(), "Café über alles.md");
            assert!(text.contains("description: Größe und Fläche\n"), "{text}");
            assert!(text.contains("Der Käse ist für die Größe der Fläche wichtig"));
        }

        #[test]
        fn a_page_without_a_title_is_named_after_its_host() {
            let root = tmp("notitle");
            let url = "https://www.example.org:8080/x";
            let r = clip_now(&root, request(url), &at(), &serve("no-title.html")).unwrap();
            assert_eq!(r.path, root.join("Links/example.org.md"));
            let text = std::fs::read_to_string(&r.path).unwrap();
            assert!(text.contains("title: example.org\n"));
            assert!(text.contains("url: https://www.example.org:8080/x\n"));
            // Another page of the same name does not replace the note.
            let again = clip_now(
                &root,
                request("https://www.example.org:8080/y"),
                &at(),
                &serve("no-title.html"),
            )
            .unwrap();
            assert_eq!(again.path, root.join("Links/example.org 2.md"));
            assert!(r.path.exists());
        }

        #[test]
        fn the_same_url_opens_the_existing_note() {
            let root = tmp("twice");
            let first = clip_now(
                &root,
                request("https://Example.com/articles/vault-first?utm_source=a#top"),
                &at(),
                &serve("article.html"),
            )
            .unwrap();
            assert!(first.created);
            let text = std::fs::read_to_string(&first.path).unwrap();
            assert!(
                text.contains("url: https://example.com/articles/vault-first\n"),
                "{text}"
            );
            // Another spelling of the address: no fetch, no second note.
            let again = clip_now(
                &root,
                request("https://example.com/articles/vault-first/?fbclid=x"),
                &at(),
                &no_network,
            )
            .unwrap();
            assert!(!again.created);
            assert_eq!(again.path, first.path);
            assert_eq!(std::fs::read_dir(root.join("Links")).unwrap().count(), 1);
            // Another page is a new note.
            let other = clip_now(
                &root,
                request("https://example.com/articles/other"),
                &at(),
                &serve("no-title.html"),
            )
            .unwrap();
            assert!(other.created);
            assert_ne!(other.path, first.path);
        }

        #[test]
        fn the_canonical_address_of_the_page_is_looked_up_too() {
            let root = tmp("canonical");
            let first = clip_now(
                &root,
                request("https://example.com/articles/vault-first"),
                &at(),
                &serve("article.html"),
            )
            .unwrap();
            let again = clip_now(
                &root,
                request("https://example.com/share/123"),
                &at(),
                &serve("article.html"),
            )
            .unwrap();
            assert!(!again.created);
            assert_eq!(again.path, first.path);
        }

        #[test]
        fn an_old_note_with_an_unnormalized_url_and_a_non_link_note_with_the_url() {
            let root = tmp("old");
            std::fs::create_dir_all(root.join("Links")).unwrap();
            std::fs::write(
                root.join("Links/Old.md"),
                "---\ntype: link\nurl: https://X.test/p/?utm_medium=m\n---\n",
            )
            .unwrap();
            std::fs::write(root.join("Plain.md"), "---\nurl: https://y.test/p\n---\n").unwrap();
            let old = clip_now(&root, request("https://x.test/p"), &at(), &no_network).unwrap();
            assert!(!old.created);
            assert_eq!(old.path, root.join("Links/Old.md"));
            let mut req = request("https://y.test/p");
            req.source = Source::Given("<title>Y</title>".into());
            assert!(clip_now(&root, req, &at(), &no_network).unwrap().created);
        }

        /// The assets of `fixtures/web/archive.html`.
        fn assets(url: &str) -> Result<Page, String> {
            let (name, mime) = match url {
                "https://example.com/img/pic.png" | "https://example.com/img/bg.png" => {
                    ("archive-pixel.png", "image/png")
                }
                "https://example.com/static/site.css" => ("archive.css", "text/css"),
                _ => return Err(format!("{url}: 404")),
            };
            Ok(Page {
                bytes: fixture(name),
                content_type: Some(mime.into()),
            })
        }

        fn clip_archive(name: &str, config: Option<&str>, git: bool) -> (TestDir, ClipResult) {
            let root = tmp(name);
            if git {
                git2::Repository::init(&root).unwrap();
            }
            if let Some(config) = config {
                std::fs::create_dir_all(root.join(".nixe")).unwrap();
                std::fs::write(root.join(".nixe/config.json"), config).unwrap();
            }
            let mut req = request("https://example.com/a");
            req.source = Source::Given(String::from_utf8(fixture("archive.html")).unwrap());
            let r = clip_now(&root, req, &at(), &assets).unwrap();
            (root, r)
        }

        #[test]
        fn without_the_setting_no_archive_is_written() {
            for config in [None, Some(r#"{"links":{"archive":[]}}"#)] {
                let (root, r) = clip_archive("archive-off", config, true);
                assert!(!root.join("Links/.archive").exists());
                assert!(!root.join(".gitignore").exists());
                let text = std::fs::read_to_string(&r.path).unwrap();
                assert!(!text.contains("archive:"), "{text}");
            }
        }

        #[test]
        fn the_html_setting_writes_one_file_and_names_it_in_the_note() {
            let (root, r) = clip_archive(
                "archive-html",
                Some(r#"{"links":{"archive":["html"]}}"#),
                true,
            );
            assert!(r.warnings.is_empty(), "{:?}", r.warnings);
            assert_eq!(r.path, root.join("Links/Archive Page.md"));
            let text = std::fs::read_to_string(&r.path).unwrap();
            assert!(
                text.contains("\narchive:\n  - .archive/Archive Page.html\n---\n"),
                "{text}"
            );
            let file =
                std::fs::read_to_string(root.join("Links/.archive/Archive Page.html")).unwrap();
            assert!(file.contains("<img src=\"data:image/png;base64,"), "{file}");
            assert!(file.contains("<style>body { background: url(\"data:image/png"));
            assert!(!file.contains("<script"));
            // The folder is ignored by Git and the file with it; nothing else is touched.
            assert_eq!(
                std::fs::read_to_string(root.join(".gitignore")).unwrap(),
                "# Nixe\nLinks/.archive/\n"
            );
            assert!(git2::Repository::open(&root)
                .unwrap()
                .is_path_ignored("Links/.archive/Archive Page.html")
                .unwrap());
            // The frontmatter is still valid YAML.
            let (fm, _) = text[4..].split_once("\n---\n").unwrap();
            let yaml: serde_yaml_ng::Value = serde_yaml_ng::from_str(fm).unwrap();
            assert_eq!(yaml["archive"][0], ".archive/Archive Page.html");
        }

        fn served(
            content_type: &'static str,
            bytes: Vec<u8>,
        ) -> impl Fn(&str) -> Result<Page, String> {
            move |_| {
                Ok(Page {
                    bytes: bytes.clone(),
                    content_type: Some(content_type.into()),
                })
            }
        }

        #[test]
        fn a_pdf_link_keeps_the_file_without_the_archive_setting() {
            let root = tmp("file-pdf");
            git2::Repository::init(&root).unwrap();
            let bytes = b"%PDF-1.4 test".to_vec();
            let fetcher = served("application/pdf", bytes.clone());
            let r = clip_now(
                &root,
                request("https://example.com/files/Annual%20Report.pdf?dl=1"),
                &at(),
                &fetcher,
            )
            .unwrap();
            assert!(r.warnings.is_empty(), "{:?}", r.warnings);
            assert_eq!(r.path, root.join("Links/Annual Report.md"));
            assert_eq!(
                std::fs::read(root.join("Links/.archive/Annual Report.pdf")).unwrap(),
                bytes
            );
            let text = std::fs::read_to_string(&r.path).unwrap();
            assert!(
                text.contains("\narchive:\n  - .archive/Annual Report.pdf\n"),
                "{text}"
            );
            assert!(text.contains("site: example.com"), "{text}");
            assert!(text.contains("## Archive"), "{text}");
            // No reader text: nothing but the empty heading follows it.
            assert!(text.trim_end().ends_with("## Archive"), "{text}");
            assert_eq!(
                std::fs::read_to_string(root.join(".gitignore")).unwrap(),
                "# Nixe\nLinks/.archive/\n"
            );
        }

        #[test]
        fn a_png_link_keeps_the_file_as_file_png() {
            let root = tmp("file-png");
            let fetcher = served("image/png; charset=binary", fixture("archive-pixel.png"));
            let r = clip_now(
                &root,
                request("https://example.com/img/sunset.png"),
                &at(),
                &fetcher,
            )
            .unwrap();
            assert!(r.warnings.is_empty(), "{:?}", r.warnings);
            assert_eq!(r.path, root.join("Links/sunset.md"));
            assert_eq!(
                std::fs::read(root.join("Links/.archive/sunset.file.png")).unwrap(),
                fixture("archive-pixel.png")
            );
            let text = std::fs::read_to_string(&r.path).unwrap();
            assert!(
                text.contains("\narchive:\n  - .archive/sunset.file.png\n"),
                "{text}"
            );
        }

        #[test]
        fn a_file_over_the_limit_gives_a_note_without_archive_and_a_warning() {
            let root = tmp("file-large");
            let big = vec![0u8; usize::try_from(fetch::MAX_FILE_BYTES).unwrap() + 1];
            let fetcher = served("application/pdf", big);
            let r = clip_now(
                &root,
                request("https://example.com/big.pdf"),
                &at(),
                &fetcher,
            )
            .unwrap();
            assert_eq!(r.warnings.len(), 1, "{:?}", r.warnings);
            assert!(r.warnings[0].contains("25 MiB"), "{:?}", r.warnings);
            assert!(!root.join("Links/.archive").exists());
            let text = std::fs::read_to_string(&r.path).unwrap();
            assert!(!text.contains("archive:"), "{text}");
            assert!(text.contains("title: big"), "{text}");
        }

        #[test]
        fn the_title_of_a_file_comes_from_its_url() {
            assert_eq!(
                file_title("https://a.com/x/My%20Doc.v2.pdf#p").as_deref(),
                Some("My Doc.v2")
            );
            assert_eq!(
                file_title("https://a.com/x/readme").as_deref(),
                Some("readme")
            );
            assert_eq!(file_title("https://a.com/").as_deref(), None);
            assert_eq!(file_title("https://a.com").as_deref(), None);
        }

        #[test]
        fn the_gitignore_is_appended_to_and_not_rewritten() {
            let root = tmp("archive-gitignore");
            std::fs::write(root.join(".gitignore"), "build/\n").unwrap();
            std::fs::create_dir_all(root.join(".nixe")).unwrap();
            std::fs::write(
                root.join(".nixe/config.json"),
                r#"{"links":{"archive":["html"]},"folders":{"links":"Reading"}}"#,
            )
            .unwrap();
            for url in ["https://example.com/a", "https://example.com/b"] {
                let mut req = request(url);
                req.source = Source::Given(String::from_utf8(fixture("archive.html")).unwrap());
                clip_now(&root, req, &at(), &assets).unwrap();
            }
            assert_eq!(
                std::fs::read_to_string(root.join(".gitignore")).unwrap(),
                "build/\n\n# Nixe\nReading/.archive/\n"
            );
            assert!(root.join("Reading/.archive/Archive Page.html").is_file());
            assert!(root.join("Reading/.archive/Archive Page 2.html").is_file());
        }

        use crate::links::render::{Format, RenderError};

        /// Answers the render with fixed results and counts the calls.
        struct Fake {
            results: Vec<(Format, Result<Vec<u8>, RenderError>)>,
            calls: std::cell::Cell<usize>,
        }

        impl Renderer for Fake {
            fn render(
                &self,
                _: &str,
                formats: &[Format],
                _: bool,
            ) -> crate::links::render::Rendered {
                self.calls.set(self.calls.get() + 1);
                assert!(!formats.is_empty());
                crate::links::render::Rendered {
                    files: self.results.clone(),
                    dom: None,
                }
            }
        }

        fn clip_rendered_with(
            name: &str,
            config: &str,
            renderer: Option<&dyn Renderer>,
        ) -> (TestDir, ClipResult) {
            let root = tmp(name);
            std::fs::create_dir_all(root.join(".nixe")).unwrap();
            std::fs::write(root.join(".nixe/config.json"), config).unwrap();
            let mut req = request("https://example.com/a");
            req.source = Source::Given(String::from_utf8(fixture("archive.html")).unwrap());
            let r = clip_with(
                &root,
                &mut KnownUrls::load(&root, &data(&root)),
                req,
                &at(),
                &assets,
                renderer,
            )
            .unwrap();
            (root, r)
        }

        #[test]
        fn the_renders_are_written_next_to_the_note_and_named_in_it() {
            let fake = Fake {
                results: vec![
                    (Format::Screenshot, Ok(b"png".to_vec())),
                    (Format::Pdf, Ok(b"pdf".to_vec())),
                ],
                calls: Default::default(),
            };
            let (root, r) = clip_rendered_with(
                "render-both",
                r#"{"links":{"archive":["html","screenshot","pdf"]}}"#,
                Some(&fake),
            );
            assert!(r.warnings.is_empty(), "{:?}", r.warnings);
            assert_eq!(fake.calls.get(), 1);
            assert_eq!(
                std::fs::read(root.join("Links/.archive/Archive Page.png")).unwrap(),
                b"png"
            );
            assert_eq!(
                std::fs::read(root.join("Links/.archive/Archive Page.pdf")).unwrap(),
                b"pdf"
            );
            let text = std::fs::read_to_string(&r.path).unwrap();
            assert!(
                text.contains(
                    "\narchive:\n  - .archive/Archive Page.html\n  - .archive/Archive Page.png\n  - .archive/Archive Page.pdf\n---\n"
                ),
                "{text}"
            );
        }

        #[test]
        fn a_format_the_platform_cannot_make_is_skipped_and_the_clip_succeeds() {
            let fake = Fake {
                results: vec![
                    (Format::Screenshot, Ok(b"png".to_vec())),
                    (
                        Format::Pdf,
                        Err(RenderError::Unsupported("pdf is not available".into())),
                    ),
                ],
                calls: Default::default(),
            };
            let (root, r) = clip_rendered_with(
                "render-partial",
                r#"{"links":{"archive":["screenshot","pdf"]}}"#,
                Some(&fake),
            );
            assert!(r.created);
            assert_eq!(r.warnings.len(), 1, "{:?}", r.warnings);
            assert!(r.warnings[0].contains("pdf is not available"));
            assert!(root.join("Links/.archive/Archive Page.png").is_file());
            assert!(!root.join("Links/.archive/Archive Page.pdf").exists());
            let text = std::fs::read_to_string(&r.path).unwrap();
            assert!(
                text.contains("  - .archive/Archive Page.png\n---\n"),
                "{text}"
            );
            assert!(!text.contains(".pdf"), "{text}");
        }

        #[test]
        fn a_page_that_does_not_render_is_saved_without_files() {
            let fake = Fake {
                results: vec![(
                    Format::Screenshot,
                    Err(RenderError::Failed("timed out".into())),
                )],
                calls: Default::default(),
            };
            let (root, r) = clip_rendered_with(
                "render-failed",
                r#"{"links":{"archive":["screenshot"]}}"#,
                Some(&fake),
            );
            assert!(r.created);
            assert!(r.warnings[0].contains("timed out"), "{:?}", r.warnings);
            assert!(!std::fs::read_to_string(&r.path)
                .unwrap()
                .contains("archive:"));
            assert!(!root.join("Links/.archive/Archive Page.png").exists());
        }

        #[test]
        fn without_a_renderer_the_cli_skips_the_renders_with_a_note() {
            let (root, r) = clip_rendered_with(
                "render-cli",
                r#"{"links":{"archive":["html","screenshot","pdf"]}}"#,
                None,
            );
            assert_eq!(r.warnings.len(), 1, "{:?}", r.warnings);
            assert!(
                r.warnings[0]
                    .contains("screenshot and pdf archive is made by the desktop app only"),
                "{:?}",
                r.warnings
            );
            assert!(root.join("Links/.archive/Archive Page.html").is_file());
            assert!(!root.join("Links/.archive/Archive Page.png").exists());
        }

        #[test]
        fn the_html_setting_alone_never_calls_the_renderer() {
            let fake = Fake {
                results: vec![],
                calls: Default::default(),
            };
            let (_root, r) = clip_rendered_with(
                "render-html-only",
                r#"{"links":{"archive":["html"]}}"#,
                Some(&fake),
            );
            assert!(r.warnings.is_empty());
            assert_eq!(fake.calls.get(), 0);
        }

        #[test]
        fn an_archive_that_cannot_be_written_is_a_warning_and_the_note_is_saved() {
            let root = tmp("archive-blocked");
            std::fs::create_dir_all(root.join(".nixe")).unwrap();
            std::fs::write(
                root.join(".nixe/config.json"),
                r#"{"links":{"archive":["html"]}}"#,
            )
            .unwrap();
            // A file where the folder should be.
            std::fs::create_dir_all(root.join("Links")).unwrap();
            std::fs::write(root.join("Links/.archive"), "").unwrap();
            let mut req = request("https://example.com/a");
            req.source = Source::Given("<title>Blocked</title>".into());
            let r = clip_now(&root, req, &at(), &no_network).unwrap();
            assert!(r.created);
            assert!(
                r.warnings
                    .iter()
                    .any(|w| w.contains("saved without the HTML archive")),
                "{:?}",
                r.warnings
            );
            assert!(!std::fs::read_to_string(&r.path)
                .unwrap()
                .contains("archive:"));
        }

        fn clip_with_config(name: &str, config: Option<&str>) -> (TestDir, ClipResult) {
            let root = tmp(name);
            if let Some(config) = config {
                std::fs::create_dir_all(root.join(".nixe")).unwrap();
                std::fs::write(root.join(".nixe/config.json"), config).unwrap();
            }
            let mut req = request("https://example.com/a");
            req.source = Source::Given("<title>T</title>".into());
            let r = clip_now(&root, req, &at(), &no_network).unwrap();
            (root, r)
        }

        #[test]
        fn the_role_links_sets_the_folder_of_new_link_notes() {
            let (root, r) =
                clip_with_config("role-set", Some(r#"{"folders":{"links":"Web/Saved"}}"#));
            assert_eq!(r.path, root.join("Web/Saved/T.md"));
            assert!(!root.join("Links").exists());
        }

        #[test]
        fn without_the_role_links_the_folder_is_links() {
            for (name, config) in [
                ("role-none", None),
                ("role-other", Some(r#"{"folders":{"inbox":"In"}}"#)),
            ] {
                let (root, r) = clip_with_config(name, config);
                assert_eq!(r.path, root.join("Links/T.md"), "{name}");
            }
        }

        #[test]
        fn a_role_outside_the_vault_is_ignored_and_the_folder_is_links() {
            for (i, role) in ["../out", "/abs/../..", "C:/x", "a/../../b"]
                .iter()
                .enumerate()
            {
                let config = format!(r#"{{"folders":{{"links":"{role}"}}}}"#);
                let (root, r) = clip_with_config(&format!("role-out{i}"), Some(&config));
                assert_eq!(r.path, root.join("Links/T.md"), "{role}");
            }
        }

        #[test]
        fn the_given_folder_wins_over_the_role_links() {
            let root = tmp("role-wins");
            std::fs::create_dir_all(root.join(".nixe")).unwrap();
            std::fs::write(
                root.join(".nixe/config.json"),
                r#"{"folders":{"links":"Web"}}"#,
            )
            .unwrap();
            let mut req = request("https://example.com/a");
            req.source = Source::Given("<title>T</title>".into());
            req.folder = Some("Mine".into());
            let r = clip_now(&root, req, &at(), &no_network).unwrap();
            assert_eq!(r.path, root.join("Mine/T.md"));
        }

        #[test]
        fn a_page_that_cannot_be_fetched_gives_a_note_titled_with_the_url_in_one_call() {
            let root = tmp("unfetched");
            std::fs::create_dir_all(root.join(".nixe")).unwrap();
            std::fs::write(
                root.join(".nixe/config.json"),
                r#"{"links":{"archive":["html"]}}"#,
            )
            .unwrap();
            let calls = std::cell::Cell::new(0);
            let down = |url: &str| {
                calls.set(calls.get() + 1);
                Err(format!("{url}: connection refused"))
            };
            let mut req = request(" https://example.com/gone ");
            req.tags = vec!["later".into()];
            let r = clip_now(&root, req, &at(), &down).unwrap();
            assert_eq!(calls.get(), 1);
            assert!(r.created);
            assert_eq!(
                r.fetch_error.as_deref(),
                Some("https://example.com/gone: connection refused")
            );
            assert!(r.warnings.is_empty(), "{:?}", r.warnings);
            assert_eq!(r.path, root.join("Links/https---example.com-gone.md"));
            let text = std::fs::read_to_string(&r.path).unwrap();
            assert!(
                text.starts_with(
                    "---\ntype: link\nurl: https://example.com/gone\n\
                     title: https://example.com/gone\ntags:\n  - later\n"
                ),
                "{text}"
            );
            assert!(!text.contains("## Archive"), "{text}");
            assert!(!text.contains("archive:"), "{text}");
            assert!(!root.join("Links/.archive").exists());
        }

        fn known(pairs: &[(&str, &str)]) -> KnownUrls {
            let mut known = KnownUrls::default();
            for (url, path) in pairs {
                known.add(url, PathBuf::from(path));
            }
            known
        }

        #[test]
        fn resolve_checks_the_url_and_finds_the_note_in_any_spelling() {
            let known = known(&[("https://example.com/a?utm_source=x", "/v/Links/A.md")]);
            let mut warnings = Vec::new();
            assert_eq!(
                resolve(" https://EXAMPLE.com/a/#top ", &known, &mut warnings),
                Ok(Resolved::Existing(PathBuf::from("/v/Links/A.md")))
            );
            assert_eq!(
                resolve(" https://example.com/b ", &known, &mut warnings),
                Ok(Resolved::New("https://example.com/b".into()))
            );
            assert!(matches!(
                resolve("ftp://example.com/a", &known, &mut warnings),
                Err(ClipError::Url(_))
            ));
            assert!(warnings.is_empty(), "{warnings:?}");
        }

        #[test]
        fn resolve_warns_once_when_the_index_is_not_readable() {
            let known = KnownUrls {
                unreadable: Some("locked".into()),
                ..KnownUrls::default()
            };
            let mut warnings = Vec::new();
            assert_eq!(
                resolve("https://example.com/a", &known, &mut warnings),
                Ok(Resolved::New("https://example.com/a".into()))
            );
            assert_eq!(
                warnings,
                ["https://example.com/a: index not readable (locked); not checked for a saved copy"]
            );
        }

        #[test]
        fn known_urls_are_read_once_from_the_index_and_keep_the_first_note() {
            let root = tmp("known");
            std::fs::create_dir_all(root.join("Links")).unwrap();
            for name in ["B", "A"] {
                std::fs::write(
                    root.join(format!("Links/{name}.md")),
                    "---\ntype: link\nurl: https://X.test/p/?utm_medium=m\n---\n",
                )
                .unwrap();
            }
            std::fs::write(root.join("Plain.md"), "---\nurl: https://y.test/p\n---\n").unwrap();
            crate::index::OPENS.with(|n| n.set(0));
            let mut known = KnownUrls::load(&root, &data(&root));
            assert_eq!(crate::index::OPENS.with(|n| n.get()), 1);
            let root = dunce::canonicalize(&root).unwrap();
            assert_eq!(
                known.find("https://x.test/p"),
                Some(&*root.join("Links/A.md"))
            );
            assert_eq!(known.find("https://y.test/p"), None);
            known.add("https://y.test/p/", root.join("Links/Y.md"));
            assert_eq!(
                known.find("https://Y.test/p"),
                Some(&*root.join("Links/Y.md"))
            );
        }

        #[test]
        fn source_fetches_only_for_fetch_and_a_failure_is_data() {
            let given = source(
                Source::Given("<p>x</p>".into()),
                "https://a.test/",
                &no_network,
            );
            assert_eq!(given.html.as_deref(), Some("<p>x</p>"));
            let export = Export {
                title: Some("Saved".into()),
                description: None,
            };
            let exported = source(
                Source::Export(export.clone()),
                "https://a.test/",
                &no_network,
            );
            assert_eq!(
                exported,
                Sourced {
                    html: None,
                    fetch_error: None,
                    export: Some(export.clone()),
                    ..Sourced::default()
                }
            );
            let fetched = source(
                Source::Fetch(None),
                "https://a.test/",
                &serve("latin1.html"),
            );
            assert!(fetched.html.unwrap().contains("Käse"));
            let down = |url: &str| Err(format!("{url}: 404"));
            assert_eq!(
                source(
                    Source::Fetch(Some(export.clone())),
                    "https://a.test/",
                    &down
                ),
                Sourced {
                    html: None,
                    fetch_error: Some("https://a.test/: 404".into()),
                    export: Some(export),
                    ..Sourced::default()
                }
            );
        }

        fn draft(req: &ClipRequest, html: Option<&str>, sourced: Sourced) -> Draft {
            let root = tmp("compose");
            let root = dunce::canonicalize(&root).unwrap();
            let meta = note::extract_metadata(html.unwrap_or_default());
            let sourced = Sourced {
                html: html.map(str::to_string),
                ..sourced
            };
            let given = req.url.trim();
            compose(
                &root,
                req,
                given,
                &url::normalize(given),
                &meta,
                &sourced,
                &at(),
                &mut Vec::new(),
            )
            .unwrap()
        }

        #[test]
        fn compose_takes_the_typed_description_else_the_page_else_the_export() {
            let page = Some(
                "<head><title>Page</title><meta name=description content='Of the page'></head>",
            );
            let export = Sourced {
                export: Some(Export {
                    title: Some("Bookmark".into()),
                    description: Some("Of the export".into()),
                }),
                ..Sourced::default()
            };
            let mut req = request("https://example.com/a");
            req.description = Some("Typed".into());
            assert_eq!(
                draft(&req, page, export.clone()).description.as_deref(),
                Some("Typed")
            );
            req.description = None;
            assert_eq!(
                draft(&req, page, export.clone()).description.as_deref(),
                Some("Of the page")
            );
            assert_eq!(
                draft(&req, Some("<title>Page</title>"), export.clone())
                    .description
                    .as_deref(),
                Some("Of the export")
            );
            assert_eq!(
                draft(&req, page, Sourced::default()).description.as_deref(),
                Some("Of the page")
            );
        }

        #[test]
        fn compose_titles_a_note_without_a_page_after_the_export_or_the_url() {
            let req = request("https://www.example.com/a");
            let bookmark = Export {
                title: Some("Bookmark".into()),
                description: None,
            };
            // A page: its title, never the one of the export; without one the host.
            let with_page = Sourced {
                export: Some(bookmark.clone()),
                ..Sourced::default()
            };
            assert_eq!(
                draft(&req, Some("<title>Page</title>"), with_page.clone()).title,
                "Page"
            );
            assert_eq!(
                draft(&req, Some(""), with_page.clone()).title,
                "example.com"
            );
            // No page: the export, else the URL of a failed fetch, else the host.
            assert_eq!(draft(&req, None, with_page).title, "Bookmark");
            let failed = Sourced {
                fetch_error: Some("down".into()),
                ..Sourced::default()
            };
            assert_eq!(
                draft(&req, None, failed.clone()).title,
                "https://www.example.com/a"
            );
            let mut titled = request("https://www.example.com/a");
            titled.title = Some("Mine".into());
            assert_eq!(draft(&titled, None, failed).title, "Mine");
            let untitled = Sourced {
                export: Some(Export::default()),
                ..Sourced::default()
            };
            assert_eq!(draft(&req, None, untitled).title, "example.com");
        }

        #[test]
        fn archive_page_makes_copies_only_of_a_page() {
            let root = tmp("archive-stage");
            std::fs::create_dir_all(root.join(".nixe")).unwrap();
            std::fs::write(
                root.join(".nixe/config.json"),
                r#"{"links":{"archive":["html"]}}"#,
            )
            .unwrap();
            let root = dunce::canonicalize(&root).unwrap();
            let req = request("https://example.com/a");
            let mut d = draft(&req, None, Sourced::default());
            d.path = root.join("Links/A.md");
            let mut warnings = Vec::new();
            for sourced in [
                Sourced::default(),
                Sourced {
                    html: Some(String::new()),
                    ..Sourced::default()
                },
                Sourced {
                    fetch_error: Some("down".into()),
                    ..Sourced::default()
                },
            ] {
                assert!(
                    archive_page(&root, &d, &sourced, &no_network, None, &mut warnings).is_empty()
                );
            }
            assert!(!root.join("Links/.archive").exists());
            let page = Sourced {
                html: Some(String::from_utf8(fixture("archive.html")).unwrap()),
                ..Sourced::default()
            };
            assert_eq!(
                archive_page(&root, &d, &page, &assets, None, &mut warnings),
                [".archive/A.html"]
            );
            assert!(warnings.is_empty(), "{warnings:?}");
        }

        #[test]
        fn refuses_bad_urls_folders_and_failed_fetches() {
            let root = tmp("refuse");
            for url in ["ftp://x.test/", "example.com", "https://a b"] {
                assert!(matches!(
                    clip_now(&root, request(url), &at(), &no_network),
                    Err(ClipError::Url(_))
                ));
            }
            let mut req = request("https://x.test/");
            req.source = Source::Given("<title>T</title>".into());
            for folder in ["../out", "/abs", "C:/x", "a/../../b"] {
                req.folder = Some(folder.into());
                assert!(
                    matches!(
                        clip_now(&root, req.clone(), &at(), &no_network),
                        Err(ClipError::Write(_))
                    ),
                    "{folder}"
                );
            }
            let fail = |_: &str| Err("boom".into());
            // `nixe clip`, the MCP tool and the browser host refuse a page they cannot fetch.
            assert_eq!(
                clip(&root, &data(&root), request("https://x.test/"), &fail),
                Err("boom".into())
            );
            assert!(!root.join("Links").exists());
        }
    }
}
#[cfg(desktop)]
pub use clip_impl::*;
