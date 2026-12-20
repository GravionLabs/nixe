//! `nixe export-links`: the link notes of a vault as a Netscape bookmark HTML file, the format
//! that Chrome, Edge, Brave and Firefox import (see `docs/links.md`, section Export). The reverse
//! of `links::import::netscape`.

use std::collections::BTreeMap;
use std::path::Path;

use chrono::{DateTime, FixedOffset, NaiveDate};
use rusqlite::Connection;

use super::DEFAULT_FOLDER;
use crate::index::read;
use crate::vault::config::Config;

/// What an export wrote.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Exported {
    pub html: String,
    pub links: usize,
    /// The folders written, the top folder of the vault included.
    pub folders: usize,
    /// Link notes without an `http(s)` `url`.
    pub skipped: usize,
}

/// The name of the top folder of an export: the folder of the vault.
pub fn vault_name(root: &Path) -> String {
    root.file_name()
        .map_or_else(|| "Links".to_string(), |n| n.to_string_lossy().into_owned())
}

/// [`netscape`] written to `file`, which is replaced. Returns what was written, the text included.
pub fn write_file(
    conn: &Connection,
    root: &Path,
    file: &Path,
    only: Option<&str>,
) -> Result<Exported, String> {
    let exported = netscape(conn, root, &vault_name(root), only)?;
    crate::commands::export::replace_file(file, exported.html.as_bytes())
        .map_err(|e| format!("{}: {e}", file.display()))?;
    Ok(exported)
}

struct Link {
    url: String,
    title: String,
    tags: Vec<String>,
    saved: Option<DateTime<FixedOffset>>,
    description: Option<String>,
    /// The collections around it, outermost first.
    folders: Vec<String>,
}

/// A folder of the output: its links, newest first, and its sub folders by name.
#[derive(Default)]
struct Folder<'a> {
    links: Vec<&'a Link>,
    sub: BTreeMap<&'a str, Folder<'a>>,
}

/// The `type: link` notes below the links folder of `root` (or below its collection `only`) as
/// Netscape bookmark HTML. `vault_name` names the top folder. The notes come from the index
/// `conn`, which the caller has scanned.
pub fn netscape(
    conn: &Connection,
    root: &Path,
    vault_name: &str,
    only: Option<&str>,
) -> Result<Exported, String> {
    let links_folder = Config::load(root)
        .links_folder()
        .unwrap_or_else(|| DEFAULT_FOLDER.to_string());
    let links_folder = links_folder.trim_matches('/');
    let prefix = match only.map(|f| f.trim_matches('/')).filter(|f| !f.is_empty()) {
        Some(collection) => format!("{links_folder}/{collection}/"),
        None => format!("{links_folder}/"),
    };
    let db = |e: rusqlite::Error| e.to_string();
    let mut links = Vec::new();
    let mut skipped = 0;
    for note in read::notes_by_property(conn, "type", Some("link")).map_err(db)? {
        let Some(below) = note.path.strip_prefix(&prefix) else {
            continue;
        };
        let record = read::note_meta(conn, &note.path)
            .map_err(db)?
            .ok_or_else(|| format!("{}: not in the index", note.path))?;
        let text = |key: &str| {
            record
                .properties
                .iter()
                .find(|p| p.key.eq_ignore_ascii_case(key))
                .and_then(|p| p.value.as_str())
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty())
        };
        let Some(url) = text("url").filter(|u| is_http(u)) else {
            skipped += 1;
            continue;
        };
        let tags = record
            .properties
            .iter()
            .find(|p| p.key.eq_ignore_ascii_case("tags"))
            .and_then(|p| p.value.as_array())
            .map(|items| {
                items
                    .iter()
                    .filter_map(|t| t.as_str())
                    .map(|t| t.replace(',', " ").trim().to_string())
                    .filter(|t| !t.is_empty())
                    .collect()
            })
            .unwrap_or_default();
        let mut folders: Vec<String> = below.split('/').map(str::to_string).collect();
        folders.pop();
        if let Some(collection) = only.map(|f| f.trim_matches('/')).filter(|f| !f.is_empty()) {
            let mut all: Vec<String> = collection.split('/').map(str::to_string).collect();
            all.extend(folders);
            folders = all;
        }
        links.push(Link {
            title: text("title").unwrap_or(record.title),
            url,
            tags,
            saved: text("saved").and_then(|s| parse_date(&s)),
            description: text("description").map(|d| collapse(&d)),
            folders,
        });
    }
    // Newest first; a note without a date goes last.
    links.sort_by_key(|l| std::cmp::Reverse(l.saved));

    let mut top = Folder::default();
    for link in &links {
        let mut at = &mut top;
        for name in &link.folders {
            at = at.sub.entry(name).or_default();
        }
        at.links.push(link);
    }
    let mut html = String::from(
        "<!DOCTYPE NETSCAPE-Bookmark-file-1>\n\
         <!-- This is an automatically generated file. It will be read and overwritten. -->\n\
         <META HTTP-EQUIV=\"Content-Type\" CONTENT=\"text/html; charset=UTF-8\">\n\
         <TITLE>Bookmarks</TITLE>\n\
         <H1>Bookmarks</H1>\n\
         <DL><p>\n",
    );
    let mut folders = 0;
    if !links.is_empty() {
        folders = write_folder(&mut html, vault_name, &top, 1);
    }
    html.push_str("</DL><p>\n");
    Ok(Exported {
        html,
        links: links.len(),
        folders,
        skipped,
    })
}

/// Writes `folder` as `<DT><H3>` with its list; returns the number of folders written.
fn write_folder(out: &mut String, name: &str, folder: &Folder, depth: usize) -> usize {
    let pad = "    ".repeat(depth);
    out.push_str(&format!(
        "{pad}<DT><H3>{}</H3>\n{pad}<DL><p>\n",
        escape(name)
    ));
    let inner = "    ".repeat(depth + 1);
    for link in &folder.links {
        out.push_str(&format!("{inner}<DT><A HREF=\"{}\"", escape(&link.url)));
        if let Some(saved) = link.saved {
            out.push_str(&format!(" ADD_DATE=\"{}\"", saved.timestamp()));
        }
        if !link.tags.is_empty() {
            out.push_str(&format!(" TAGS=\"{}\"", escape(&link.tags.join(","))));
        }
        out.push_str(&format!(">{}</A>\n", escape(&link.title)));
        if let Some(description) = &link.description {
            out.push_str(&format!("{inner}<DD>{}\n", escape(description)));
        }
    }
    let mut count = 1;
    for (name, sub) in &folder.sub {
        count += write_folder(out, name, sub, depth + 1);
    }
    out.push_str(&format!("{pad}</DL><p>\n"));
    count
}

fn is_http(url: &str) -> bool {
    let lower = url.to_ascii_lowercase();
    ["http://", "https://"]
        .iter()
        .any(|p| lower.starts_with(p) && lower.len() > p.len())
}

fn parse_date(text: &str) -> Option<DateTime<FixedOffset>> {
    DateTime::parse_from_rfc3339(text).ok().or_else(|| {
        let day = NaiveDate::parse_from_str(text.get(..10)?, "%Y-%m-%d").ok()?;
        Some(day.and_hms_opt(0, 0, 0)?.and_utc().fixed_offset())
    })
}

fn collapse(text: &str) -> String {
    text.split_whitespace().collect::<Vec<_>>().join(" ")
}

fn escape(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    for c in text.chars() {
        match c {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\'' => out.push_str("&#39;"),
            c => out.push(c),
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::index;
    use crate::test_dir::TestDir;

    fn scanned(files: &[(&str, &str)]) -> (TestDir, Connection) {
        let root = TestDir::nested("nixe-export-links-", "vault");
        for (name, text) in files {
            let path = root.join(name);
            std::fs::create_dir_all(path.parent().unwrap()).unwrap();
            std::fs::write(path, text).unwrap();
        }
        let mut conn = index::open(&root.with_extension("sqlite")).unwrap();
        index::scan(&mut conn, &root, |_| {}).unwrap();
        (root, conn)
    }

    fn note(url: &str, title: &str, extra: &str) -> String {
        format!("---\ntype: link\nurl: {url}\ntitle: {title}\n{extra}---\n\nBody\n")
    }

    #[test]
    fn writes_the_file_of_a_collection_only() {
        let (root, conn) = scanned(&[
            ("Links/A.md", &note("https://a.test/", "Alpha", "")),
            ("Links/Dev/B.md", &note("https://b.test/", "Beta", "")),
        ]);
        let all = root.join("all.html");
        let written = write_file(&conn, &root, &all, None).unwrap();
        assert_eq!(written.links, 2);
        let text = std::fs::read_to_string(&all).unwrap();
        assert!(text.contains("Alpha") && text.contains("Beta"));
        let dev = root.join("dev.html");
        let written = write_file(&conn, &root, &dev, Some("Dev")).unwrap();
        assert_eq!(written.links, 1);
        let text = std::fs::read_to_string(&dev).unwrap();
        assert!(text.contains("Beta") && !text.contains("Alpha"));
    }

    #[test]
    fn a_file_that_cannot_be_written_is_an_error() {
        let (root, conn) = scanned(&[("Links/A.md", &note("https://a.test/", "Alpha", ""))]);
        let err = write_file(&conn, &root, &root.join("missing/out.html"), None).unwrap_err();
        assert!(err.contains("out.html"), "{err}");
    }

    #[test]
    fn escapes_text_and_attributes() {
        let (root, conn) = scanned(&[(
            "Links/A.md",
            &note(
                "'https://x.test/?a=1&b=<2>'",
                "'Fish & \"Chips\" <b>'",
                "description: 'a < b & c'\n",
            ),
        )]);
        let out = netscape(&conn, &root, "vault", None).unwrap();
        assert!(out
            .html
            .contains("HREF=\"https://x.test/?a=1&amp;b=&lt;2&gt;\""));
        assert!(out
            .html
            .contains(">Fish &amp; &quot;Chips&quot; &lt;b&gt;</A>"));
        assert!(out.html.contains("<DD>a &lt; b &amp; c\n"));
        assert!(out.html.starts_with("<!DOCTYPE NETSCAPE-Bookmark-file-1>"));
    }

    #[test]
    fn skips_notes_without_a_web_address_and_counts_them() {
        let (root, conn) = scanned(&[
            ("Links/A.md", &note("https://a.test/", "A", "")),
            ("Links/B.md", &note("ftp://b.test/", "B", "")),
            ("Links/C.md", "---\ntype: link\ntitle: C\n---\n"),
            ("Other/D.md", &note("https://d.test/", "D", "")),
            ("Links/E.md", "---\ntitle: E\nurl: https://e.test/\n---\n"),
        ]);
        let out = netscape(&conn, &root, "vault", None).unwrap();
        assert_eq!((out.links, out.folders, out.skipped), (1, 1, 2));
        assert!(!out.html.contains("ftp://"));
    }

    #[test]
    fn newest_first_and_empty_vault_has_no_folder() {
        let (root, conn) = scanned(&[
            (
                "Links/Old.md",
                &note("https://old.test/", "Old", "saved: 2020-01-01T00:00:00Z\n"),
            ),
            (
                "Links/New.md",
                &note("https://new.test/", "New", "saved: 2025-01-01T00:00:00Z\n"),
            ),
            ("Links/None.md", &note("https://none.test/", "None", "")),
        ]);
        let html = netscape(&conn, &root, "vault", None).unwrap().html;
        let at = |s: &str| html.find(s).unwrap();
        assert!(at("new.test") < at("old.test") && at("old.test") < at("none.test"));
        assert!(html.contains("ADD_DATE=\"1735689600\""));
        let (root, conn) = scanned(&[("Plain.md", "text")]);
        let out = netscape(&conn, &root, "vault", None).unwrap();
        assert_eq!((out.links, out.folders), (0, 0));
        assert!(!out.html.contains("<H3>"));
    }

    #[test]
    fn a_collection_alone_keeps_its_place_in_the_folders() {
        let (root, conn) = scanned(&[
            (
                "Links/Recipes/Soup.md",
                &note("https://soup.test/", "Soup", ""),
            ),
            (
                "Links/Recipes/Baking/Bread.md",
                &note("https://bread.test/", "Bread", ""),
            ),
            ("Links/Recipes/Empty/.keep", ""),
            (
                "Links/Other/Tool.md",
                &note("https://tool.test/", "Tool", ""),
            ),
            ("Links/Root.md", &note("https://root.test/", "Root", "")),
        ]);
        let out = netscape(&conn, &root, "vault", Some("Recipes")).unwrap();
        assert_eq!((out.links, out.folders), (2, 3));
        assert!(!out.html.contains("tool.test") && !out.html.contains("root.test"));
        assert!(!out.html.contains("Empty"));
        #[cfg(desktop)]
        {
            let entries = super::super::import::parse(&out.html).unwrap();
            let folders: Vec<_> = entries.iter().map(|e| e.folders.clone()).collect();
            assert!(folders.contains(&vec!["vault".into(), "Recipes".into()]));
            assert!(folders.contains(&vec!["vault".into(), "Recipes".into(), "Baking".into()]));
        }
    }

    #[cfg(desktop)]
    #[test]
    fn round_trips_through_the_import_parser() {
        let (root, conn) = scanned(&[
            (
                "Links/Recipes/Soup.md",
                &note(
                    "https://soup.test/a?x=1&y=2",
                    "'Soup & \"Stew\" <hot>'",
                    "tags:\n  - food\n  - quick\nsaved: 2026-11-20T09:30:00+01:00\n",
                ),
            ),
            (
                "Links/Plain.md",
                &note(
                    "https://plain.test/",
                    "Plain",
                    "saved: 2026-11-21T18:05:00Z\n",
                ),
            ),
        ]);
        let out = netscape(&conn, &root, "My vault", None).unwrap();
        let entries = super::super::import::parse(&out.html).unwrap();
        assert_eq!(entries.len(), 2);
        // Newest first.
        assert_eq!(entries[0].url, "https://plain.test/");
        assert_eq!(entries[0].folders, ["My vault"]);
        assert_eq!(
            entries[0].saved.as_deref(),
            Some("2026-11-21T18:05:00+00:00")
        );
        let soup = &entries[1];
        assert_eq!(soup.url, "https://soup.test/a?x=1&y=2");
        assert_eq!(soup.title.as_deref(), Some("Soup & \"Stew\" <hot>"));
        assert_eq!(soup.tags, ["food", "quick"]);
        assert_eq!(soup.folders, ["My vault", "Recipes"]);
        assert_eq!(soup.saved.as_deref(), Some("2026-11-20T08:30:00+00:00"));
    }

    #[cfg(desktop)]
    #[test]
    fn the_fixture_vault_round_trips() {
        let vault = Path::new(env!("CARGO_MANIFEST_DIR")).join("../fixtures/vault");
        let data = TestDir::new("nixe-export-fixture-");
        let mut conn = index::open(&data.join("index.sqlite")).unwrap();
        index::scan(&mut conn, &vault, |_| {}).unwrap();
        let out = netscape(&conn, &vault, "vault", None).unwrap();
        let entries = super::super::import::parse(&out.html).unwrap();
        assert_eq!(entries.len(), 2);
        let article = entries
            .iter()
            .find(|e| e.url == "https://example.com/articles/vault-first")
            .unwrap();
        assert_eq!(article.title.as_deref(), Some("Example Article"));
        assert_eq!(article.tags, ["reading", "example"]);
        assert_eq!(article.folders, ["vault"]);
        assert_eq!(article.saved.as_deref(), Some("2026-11-20T08:30:00+00:00"));
    }
}
