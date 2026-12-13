//! The share queue of iOS (#945, `docs/links.md`, "Share from iOS"): the share extension of the
//! app ("Share → Nixe") writes each shared URL with its title as one file into the folder
//! [`DIR`] of the app group [`APP_GROUP`]. The app reads the folder when a vault opens and when
//! it returns to the foreground and saves every entry as a link note. The page is fetched like
//! on the desktop (#946): its title, description and reader text fill the note. A page that cannot
//! be fetched still gives a note with the URL and the shared title; the reason is logged.
//!
//! One file per entry, so the two processes never write the same file: the extension writes
//! `<milliseconds since 1970>-<uuid>.json` atomically, the app reads the files in name order
//! and removes one only after its note is saved (or found already saved). An entry that cannot
//! be read, has no `http(s)` URL or another [`VERSION`] is skipped and stays in the folder; the
//! others are saved.

use std::path::{Path, PathBuf};
use std::sync::Mutex;

use chrono::{DateTime, FixedOffset};
use serde::Deserialize;

use super::fetch::{self, Fetcher};
use super::note::{self, Note};
use super::url::{self, is_url};
use super::{free_path, host_of, KnownUrls, DEFAULT_FOLDER};
use crate::vault::config::Config;
use crate::{fileops, write};

/// The app group of the app and of its share extension (`nixe_iOS.entitlements`). `main.mm` and
/// the extension name it too; a test keeps them equal.
#[cfg_attr(
    not(test),
    expect(
        dead_code,
        reason = "`main.mm` and the share extension name it; a test keeps them equal"
    )
)]
pub const APP_GROUP: &str = "group.dev.nixe.app";
/// The folder of the queue in the container of [`APP_GROUP`].
pub const DIR: &str = "share-queue";
/// The variable through which `main.mm` hands the container of [`APP_GROUP`] to the core.
pub const CONTAINER_ENV: &str = "NIXE_APP_GROUP_CONTAINER";
/// The version of an entry that this app reads; the extension writes it as `version`.
pub const VERSION: u64 = 1;

/// One entry of the queue, version 1: `{"version": 1, "url": "…", "title": "…", "shared": "…"}`.
#[derive(Debug, Deserialize)]
struct Entry {
    url: String,
    /// The title as the sharing app gave it; empty or missing: the host of the URL.
    #[serde(default)]
    title: Option<String>,
    /// When it was shared (RFC 3339); becomes `saved` of the note.
    #[serde(default)]
    shared: Option<String>,
}

/// What became of one entry.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Outcome {
    /// A new link note (absolute path).
    Saved(PathBuf),
    /// A link note held the URL already (absolute path).
    Existing(PathBuf),
    /// Skipped with the reason; the entry stays in the queue.
    Skipped(String),
}

/// The entries of one run in queue order: the file name and what became of it.
pub type Report = Vec<(String, Outcome)>;

/// One run at a time: a vault that opens and a return to the foreground may come together.
static RUN: Mutex<()> = Mutex::new(());

/// The queue folder in the container of the app group, from [`CONTAINER_ENV`].
pub fn queue_dir() -> Option<PathBuf> {
    std::env::var_os(CONTAINER_ENV)
        .filter(|v| !v.is_empty())
        .map(|container| PathBuf::from(container).join(DIR))
}

/// The entry files of `queue` in name order (the order they were shared in).
fn entry_files(queue: &Path) -> Vec<PathBuf> {
    let Ok(entries) = std::fs::read_dir(queue) else {
        return Vec::new();
    };
    let mut files: Vec<PathBuf> = entries
        .filter_map(Result::ok)
        .map(|e| e.path())
        .filter(|p| {
            p.is_file()
                && p.extension().is_some_and(|x| x == "json")
                && !p
                    .file_name()
                    .is_some_and(|n| n.to_string_lossy().starts_with('.'))
        })
        .collect();
    files.sort();
    files
}

/// The entry of `text`, or why it is skipped.
fn parse(text: &str) -> Result<Entry, String> {
    let value: serde_json::Value =
        serde_json::from_str(text).map_err(|e| format!("not readable: {e}"))?;
    match value.get("version").and_then(serde_json::Value::as_u64) {
        Some(VERSION) => {}
        Some(other) => return Err(format!("version {other} is not known")),
        None => return Err("no version".into()),
    }
    let entry: Entry = serde_json::from_value(value).map_err(|e| format!("not readable: {e}"))?;
    if !is_url(&entry.url) {
        return Err(format!(
            "{}: not an http or https address",
            entry.url.trim()
        ));
    }
    Ok(entry)
}

/// The folder of the link notes: the role `links` of `.nixe/config.json`, else [`DEFAULT_FOLDER`].
fn links_dir(root: &Path) -> Result<PathBuf, String> {
    let folder = Config::load(root)
        .links_folder()
        .unwrap_or_else(|| DEFAULT_FOLDER.to_string());
    let rel = folder.replace('\\', "/");
    let rel = rel.trim_matches('/');
    if folder.starts_with('/') || folder.contains(':') || rel.split('/').any(|c| c == "..") {
        return Err(format!("{folder}: outside the vault"));
    }
    let dir = root.join(rel);
    fileops::create_dir(root, &dir)?;
    Ok(dir)
}

/// Writes the link note of `entry` below the canonical `root`. The page comes from `fetcher`:
/// its title wins over the shared one and its text fills the note; a failed fetch keeps the URL
/// and the shared title and comes back as the second value.
fn save(
    root: &Path,
    entry: &Entry,
    now: &DateTime<FixedOffset>,
    fetcher: Fetcher,
) -> Result<(PathBuf, Option<String>), String> {
    let given = entry.url.trim();
    let normalized = url::normalize(given);
    let host = host_of(&normalized);
    let (html, fetch_error) = match fetcher(given) {
        Ok(page) if fetch::file_extension(page.content_type.as_deref()).is_some() => (None, None),
        Ok(page) => (
            Some(fetch::decode(&page.bytes, page.content_type.as_deref())),
            None,
        ),
        Err(why) => (None, Some(why)),
    };
    let meta = note::extract_metadata(html.as_deref().unwrap_or_default());
    let reader = html
        .as_deref()
        .and_then(|h| note::reader_markdown(h, &normalized).ok());
    let shared_title = entry.title.as_deref();
    let title = [
        meta.og_title.as_deref(),
        meta.title.as_deref(),
        shared_title,
    ]
    .into_iter()
    .flatten()
    .map(|t| t.split_whitespace().collect::<Vec<_>>().join(" "))
    .find(|t| !t.is_empty())
    .unwrap_or_else(|| host.clone());
    let saved = entry
        .shared
        .as_deref()
        .and_then(|s| DateTime::parse_from_rfc3339(s.trim()).ok())
        .unwrap_or(*now)
        .format("%Y-%m-%dT%H:%M:%S%:z")
        .to_string();
    let favicon = meta
        .favicon
        .as_deref()
        .and_then(|href| url::resolve(given, href));
    let site = meta.site_name.clone().unwrap_or_else(|| host.clone());
    let path = free_path(&links_dir(root)?, &note::file_name(&title, &host));
    let text = note::render(&Note {
        url: &normalized,
        title: &title,
        tags: &[],
        saved: &saved,
        status: "unread",
        pinned: false,
        description: meta.description.as_deref(),
        image: meta.image.as_deref(),
        favicon: favicon.as_deref(),
        site: Some(&site),
        archive_files: &[],
        archive: reader.as_deref(),
        notes: None,
    });
    let write_root = write::write_root(Some(root), None, &path)?;
    write::write_text_file(&write_root, &path, &text)?;
    Ok((path, fetch_error))
}

/// [`drain_with`] over the network.
pub fn drain(
    queue: &Path,
    root: &Path,
    app_data: &Path,
    now: &DateTime<FixedOffset>,
) -> Result<Report, String> {
    drain_with(queue, root, app_data, now, &fetch::fetch)
}

/// Saves every readable entry of `queue` as a link note in the vault at `root` (its index is in
/// `app_data`) and removes the entry afterwards. A URL that a link note holds already gives
/// that note and no second one. An entry is removed only after its note is saved, also when
/// the page could not be fetched (the note then holds the URL and the shared title).
pub fn drain_with(
    queue: &Path,
    root: &Path,
    app_data: &Path,
    now: &DateTime<FixedOffset>,
    fetcher: Fetcher,
) -> Result<Report, String> {
    let _run = RUN.lock().unwrap_or_else(|e| e.into_inner());
    let files = entry_files(queue);
    if files.is_empty() {
        return Ok(Vec::new());
    }
    let root = dunce::canonicalize(root).map_err(|e| format!("{}: {e}", root.display()))?;
    let mut known = KnownUrls::load(&root, app_data);
    let mut report = Vec::new();
    for file in files {
        let name = file
            .file_name()
            .map(|n| n.to_string_lossy().into_owned())
            .unwrap_or_default();
        let outcome = match std::fs::read_to_string(&file)
            .map_err(|e| format!("not readable: {e}"))
            .and_then(|text| parse(&text))
        {
            Err(why) => Outcome::Skipped(why),
            Ok(entry) => match known.find(&entry.url).map(Path::to_path_buf) {
                Some(existing) => Outcome::Existing(existing),
                None => match save(&root, &entry, now, fetcher) {
                    Ok((path, fetch_error)) => {
                        if let Some(why) = fetch_error {
                            log::warn!("share queue: {name} saved without the page: {why}");
                        }
                        known.add(&entry.url, path.clone());
                        Outcome::Saved(path)
                    }
                    Err(why) => Outcome::Skipped(why),
                },
            },
        };
        if matches!(outcome, Outcome::Saved(_) | Outcome::Existing(_)) {
            // Left behind, the entry finds its note the next time and is removed then.
            if let Err(e) = std::fs::remove_file(&file) {
                log::warn!("share queue: {name} not removed: {e}");
            }
        }
        if let Outcome::Skipped(why) = &outcome {
            log::warn!("share queue: {name} skipped: {why}");
        }
        report.push((name, outcome));
    }
    Ok(report)
}

/// The note the app opens after a run: the one of the last entry that was saved or found.
pub fn last_note(report: &Report) -> Option<&Path> {
    report.iter().rev().find_map(|(_, outcome)| match outcome {
        Outcome::Saved(path) | Outcome::Existing(path) => Some(path.as_path()),
        Outcome::Skipped(_) => None,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_dir::TestDir;
    use chrono::TimeZone;
    use std::fs;

    fn now() -> DateTime<FixedOffset> {
        FixedOffset::east_opt(3600)
            .unwrap()
            .with_ymd_and_hms(2026, 12, 5, 14, 0, 0)
            .unwrap()
    }

    struct Setup {
        _dir: TestDir,
        queue: PathBuf,
        root: PathBuf,
        data: PathBuf,
    }

    fn setup() -> Setup {
        let dir = TestDir::new("nixe-share-");
        let queue = dir.join("group").join(DIR);
        let root = dir.join("vault");
        let data = dir.join("data");
        for d in [&queue, &root, &data] {
            fs::create_dir_all(d).unwrap();
        }
        let root = dunce::canonicalize(&root).unwrap();
        Setup {
            _dir: dir,
            queue,
            root,
            data,
        }
    }

    /// The drain without a page: every fetch fails, so the notes hold what the entry says.
    fn drain(
        queue: &Path,
        root: &Path,
        app_data: &Path,
        now: &DateTime<FixedOffset>,
    ) -> Result<Report, String> {
        drain_with(queue, root, app_data, now, &|_| Err("offline".into()))
    }

    fn put(queue: &Path, name: &str, json: &str) {
        fs::write(queue.join(name), json).unwrap();
    }

    fn left(queue: &Path) -> Vec<String> {
        entry_files(queue)
            .iter()
            .map(|p| p.file_name().unwrap().to_string_lossy().into_owned())
            .collect()
    }

    #[test]
    fn an_entry_becomes_a_link_note_and_is_removed() {
        let s = setup();
        put(
            &s.queue,
            "1-a.json",
            r#"{"version":1,"url":"https://www.example.org/a/?utm_source=x","title":"  An  article: one ","shared":"2026-12-04T08:15:00+01:00"}"#,
        );
        let report = drain(&s.queue, &s.root, &s.data, &now()).unwrap();
        let path = s.root.join("Links").join("An article- one.md");
        assert_eq!(
            report,
            vec![("1-a.json".into(), Outcome::Saved(path.clone()))]
        );
        assert_eq!(
            fs::read_to_string(&path).unwrap(),
            "---\ntype: link\nurl: https://www.example.org/a\ntitle: 'An article: one'\ntags: []\n\
             saved: 2026-12-04T08:15:00+01:00\nstatus: unread\nsite: example.org\n---\n\n## Notes\n"
        );
        assert!(left(&s.queue).is_empty());
        assert_eq!(last_note(&report), Some(path.as_path()));
    }

    #[test]
    fn without_title_and_time_the_host_and_now_stand_in() {
        let s = setup();
        put(
            &s.queue,
            "1.json",
            r#"{"version":1,"url":"https://example.org/x"}"#,
        );
        let report = drain(&s.queue, &s.root, &s.data, &now()).unwrap();
        let path = s.root.join("Links").join("example.org.md");
        assert_eq!(report[0].1, Outcome::Saved(path.clone()));
        let text = fs::read_to_string(path).unwrap();
        assert!(text.contains("title: example.org\n"), "{text}");
        assert!(
            text.contains("saved: 2026-12-05T14:00:00+01:00\n"),
            "{text}"
        );
    }

    #[test]
    fn the_links_role_names_the_folder() {
        let s = setup();
        fs::create_dir_all(s.root.join(".nixe")).unwrap();
        fs::write(
            s.root.join(".nixe/config.json"),
            r#"{"folders":{"links":{"path":"Reading"}}}"#,
        )
        .unwrap();
        put(
            &s.queue,
            "1.json",
            r#"{"version":1,"url":"https://example.org/","title":"T"}"#,
        );
        let report = drain(&s.queue, &s.root, &s.data, &now()).unwrap();
        assert_eq!(
            report[0].1,
            Outcome::Saved(s.root.join("Reading").join("T.md"))
        );
    }

    #[test]
    fn a_url_saved_already_gives_the_existing_note() {
        let s = setup();
        fs::create_dir_all(s.root.join("Links")).unwrap();
        let existing = s.root.join("Links").join("Old.md");
        fs::write(
            &existing,
            "---\ntype: link\nurl: https://example.org/a\ntitle: Old\n---\n",
        )
        .unwrap();
        put(
            &s.queue,
            "1.json",
            r#"{"version":1,"url":"https://example.org/a/#top","title":"New"}"#,
        );
        // Twice in one run: the second finds the note of the first.
        put(
            &s.queue,
            "2.json",
            r#"{"version":1,"url":"https://example.org/b","title":"B"}"#,
        );
        put(
            &s.queue,
            "3.json",
            r#"{"version":1,"url":"https://example.org/b?utm_medium=s","title":"B again"}"#,
        );
        let report = drain(&s.queue, &s.root, &s.data, &now()).unwrap();
        let b = s.root.join("Links").join("B.md");
        assert_eq!(
            report,
            vec![
                ("1.json".into(), Outcome::Existing(existing.clone())),
                ("2.json".into(), Outcome::Saved(b.clone())),
                ("3.json".into(), Outcome::Existing(b.clone())),
            ]
        );
        assert!(!s.root.join("Links").join("New.md").exists());
        assert!(!s.root.join("Links").join("B again.md").exists());
        assert!(left(&s.queue).is_empty());
        assert_eq!(last_note(&report), Some(b.as_path()));
    }

    #[test]
    fn unreadable_entries_are_skipped_and_stay() {
        let s = setup();
        put(&s.queue, "1.json", "{not json");
        put(
            &s.queue,
            "2.json",
            r#"{"version":2,"url":"https://example.org/new","title":"N"}"#,
        );
        put(&s.queue, "3.json", r#"{"url":"https://example.org/none"}"#);
        put(
            &s.queue,
            "4.json",
            r#"{"version":1,"url":"file:///etc/passwd"}"#,
        );
        put(&s.queue, "5.json", r#"{"version":1,"title":"no url"}"#);
        put(
            &s.queue,
            "6.json",
            r#"{"version":1,"url":"https://example.org/ok","title":"Ok"}"#,
        );
        put(&s.queue, "7.partial", "partly written");
        put(&s.queue, ".8.json", "hidden");
        let report = drain(&s.queue, &s.root, &s.data, &now()).unwrap();
        let outcomes: Vec<_> = report.iter().map(|(n, o)| (n.as_str(), o)).collect();
        assert_eq!(outcomes.len(), 6);
        for (name, outcome) in &outcomes[..5] {
            assert!(
                matches!(outcome, Outcome::Skipped(_)),
                "{name}: {outcome:?}"
            );
        }
        assert_eq!(
            outcomes[1].1,
            &Outcome::Skipped("version 2 is not known".into())
        );
        assert_eq!(outcomes[2].1, &Outcome::Skipped("no version".into()));
        assert_eq!(
            outcomes[5],
            (
                "6.json",
                &Outcome::Saved(s.root.join("Links").join("Ok.md"))
            )
        );
        assert_eq!(
            left(&s.queue),
            ["1.json", "2.json", "3.json", "4.json", "5.json"]
        );
        assert!(s.queue.join("7.partial").exists());
    }

    #[test]
    fn an_entry_whose_note_cannot_be_written_stays() {
        let s = setup();
        // A file where the folder of the link notes should be.
        fs::write(s.root.join("Links"), "").unwrap();
        put(
            &s.queue,
            "1.json",
            r#"{"version":1,"url":"https://example.org/a","title":"A"}"#,
        );
        let report = drain(&s.queue, &s.root, &s.data, &now()).unwrap();
        assert!(matches!(report[0].1, Outcome::Skipped(_)), "{report:?}");
        assert_eq!(left(&s.queue), ["1.json"]);
        assert_eq!(last_note(&report), None);
    }

    #[test]
    fn a_missing_or_empty_queue_does_nothing() {
        let s = setup();
        assert!(drain(&s.queue.join("none"), &s.root, &s.data, &now())
            .unwrap()
            .is_empty());
        assert!(drain(&s.queue, &s.root, &s.data, &now())
            .unwrap()
            .is_empty());
        assert!(!s.root.join("Links").exists());
    }

    /// The app, `main.mm` and the share extension name one app group, folder and version.
    #[test]
    fn the_xcode_project_agrees_with_the_core() {
        let apple = Path::new(env!("CARGO_MANIFEST_DIR")).join("gen/apple");
        let read = |rel: &str| fs::read_to_string(apple.join(rel)).unwrap();
        for entitlements in [
            "nixe_iOS/nixe_iOS.entitlements",
            "ShareExtension/ShareExtension.entitlements",
        ] {
            let text = read(entitlements);
            assert!(
                text.contains("com.apple.security.application-groups"),
                "{entitlements}"
            );
            assert!(
                text.contains(&format!("<string>{APP_GROUP}</string>")),
                "{entitlements}"
            );
        }
        let main = read("Sources/nixe/main.mm");
        assert!(main.contains(&format!("@\"{APP_GROUP}\"")), "{main}");
        assert!(main.contains(&format!("\"{CONTAINER_ENV}\"")), "{main}");
        let swift = read("ShareExtension/ShareViewController.swift");
        assert!(swift.contains(&format!("appGroup = \"{APP_GROUP}\"")));
        assert!(swift.contains(&format!("queueDir = \"{DIR}\"")));
        assert!(swift.contains(&format!("version = {VERSION}\n")));
        let project = read("project.yml");
        assert_eq!(project.matches(APP_GROUP).count(), 2, "{project}");
        assert!(project.contains("- target: ShareExtension"));
    }

    #[test]
    fn the_queue_lies_in_the_container_of_the_app_group() {
        // The only test that touches the variable.
        std::env::set_var(CONTAINER_ENV, "/group");
        assert_eq!(queue_dir(), Some(PathBuf::from("/group").join(DIR)));
        std::env::set_var(CONTAINER_ENV, "");
        assert_eq!(queue_dir(), None);
        std::env::remove_var(CONTAINER_ENV);
        assert_eq!(queue_dir(), None);
    }

    const PAGE: &str = "<html><head><title>Page title</title>\
        <meta name=\"description\" content=\"About it\"><meta property=\"og:site_name\" content=\"Site\">\
        </head><body><article><h1>Page title</h1><p>The text of the page is long enough to read. \
        It has two sentences, and more words than a stub.</p></article></body></html>";

    #[test]
    fn a_fetched_page_fills_the_note() {
        let s = setup();
        put(
            &s.queue,
            "1.json",
            r#"{"version":1,"url":"https://example.org/p","title":"Shared"}"#,
        );
        let fetcher = |url: &str| {
            assert_eq!(url, "https://example.org/p");
            Ok(fetch::Page {
                bytes: PAGE.as_bytes().to_vec(),
                content_type: Some("text/html; charset=utf-8".into()),
            })
        };
        let report = drain_with(&s.queue, &s.root, &s.data, &now(), &fetcher).unwrap();
        let Outcome::Saved(path) = &report[0].1 else {
            panic!("{report:?}")
        };
        let text = fs::read_to_string(path).unwrap();
        assert!(text.contains("title: Page title\n"), "{text}");
        assert!(text.contains("description: About it\n"), "{text}");
        assert!(text.contains("site: Site\n"), "{text}");
        assert!(text.contains("## Archive"), "{text}");
        assert!(text.contains("The text of the page"), "{text}");
        assert!(left(&s.queue).is_empty());
    }

    #[test]
    fn a_failed_fetch_keeps_the_url_and_the_shared_title() {
        let s = setup();
        put(
            &s.queue,
            "1.json",
            r#"{"version":1,"url":"https://example.org/p","title":"Shared","shared":"2026-12-04T08:15:00+01:00"}"#,
        );
        let report = drain(&s.queue, &s.root, &s.data, &now()).unwrap();
        let Outcome::Saved(path) = &report[0].1 else {
            panic!("{report:?}")
        };
        let text = fs::read_to_string(path).unwrap();
        assert!(text.contains("url: https://example.org/p\n"), "{text}");
        assert!(text.contains("title: Shared\n"), "{text}");
        assert!(!text.contains("## Archive"), "{text}");
        assert!(left(&s.queue).is_empty());
    }

    #[test]
    fn a_pdf_keeps_the_shared_title_without_reader_text() {
        let s = setup();
        put(
            &s.queue,
            "1.json",
            r#"{"version":1,"url":"https://example.org/a.pdf","title":"Paper"}"#,
        );
        let fetcher = |_: &str| {
            Ok(fetch::Page {
                bytes: b"%PDF-1.7".to_vec(),
                content_type: Some("application/pdf".into()),
            })
        };
        let report = drain_with(&s.queue, &s.root, &s.data, &now(), &fetcher).unwrap();
        let Outcome::Saved(path) = &report[0].1 else {
            panic!("{report:?}")
        };
        let text = fs::read_to_string(path).unwrap();
        assert!(text.contains("title: Paper\n"), "{text}");
        assert!(!text.contains("%PDF"), "{text}");
    }
}
