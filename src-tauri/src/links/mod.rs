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
pub mod clip_command;
#[cfg(desktop)]
pub mod collections;
pub mod dead;
pub mod export;
// The HTTP client builds on every platform: iOS fetches a shared link (`share`).
pub mod fetch;
// The file tree moves link notes on every platform: their archive files follow.
pub mod follow;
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

/// The clip code lives in one module so that a single `cfg` keeps it off mobile. Its parts are
/// the files of `links/clip_impl/`; [`compose`] stays here.
///
/// A clip runs in stages (`docs/links.md`, "Clip stages"): [`resolve`] checks the URL and finds
/// the note that holds it already in [`KnownUrls`], [`source`] gets the page (given, from an
/// export or fetched; a failed fetch is data, not an error), [`compose`] makes the note from the
/// metadata and the reader text, [`archive_page`] stores the copies of `links.archive`, and
/// [`write_note`] writes the note with their names. [`clip_with`] runs them in that order.
#[cfg(desktop)]
mod clip_impl {
    mod archive_files;
    mod request;
    mod run;
    mod save;
    mod stages;
    #[cfg(test)]
    mod tests;

    use std::path::{Path, PathBuf};

    use chrono::{DateTime, FixedOffset};

    use super::note::{self, Metadata};
    use super::{fetch, free_path, host_of, url, DEFAULT_FOLDER};
    use crate::cli_write;
    use crate::vault::config::Config;

    pub use archive_files::archive_page;
    pub(super) use archive_files::write_archive_bytes;
    pub use request::*;
    pub use run::{clip, clip_with};
    pub use save::*;
    use stages::file_title;
    pub use stages::{resolve, source, write_note, Resolved, Sourced, SourcedFile};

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
}
#[cfg(desktop)]
pub use clip_impl::*;
