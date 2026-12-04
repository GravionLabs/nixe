//! The Omnivore ZIP export: `metadata_*.json` (arrays of `{"url", "title", "description",
//! "labels", "savedAt", "state", "slug", …}`), `content/<slug>.html` (the reader text) and
//! `highlights/<slug>.md` (the text under `## Notes` is the user's note). Highlights as such are
//! not imported.
//!
//! The ZIP is untrusted: an entry name is only compared with the names looked up
//! (`content/<slug>.html`, `highlights/<slug>.md`), never used as a path, and every entry is read
//! up to [`MAX_ENTRY`] bytes.

use std::io::{Cursor, Read};

use serde_json::Value;
use zip::ZipArchive;

use super::{saved_from_iso, Entry};

/// The largest entry that is read; a bigger one is a ZIP bomb or no export of a reading list.
const MAX_ENTRY: u64 = 64 * 1024 * 1024;

const NOT_OMNIVORE: &str =
    "the ZIP is not an Omnivore export (no `metadata_*.json`); Nixe imports bookmark HTML, \
     Pocket, Raindrop, Linkwarden, Wallabag and Omnivore exports";

/// Whether `bytes` start like a ZIP file.
pub fn is_zip(bytes: &[u8]) -> bool {
    bytes.starts_with(b"PK\x03\x04") || bytes.starts_with(b"PK\x05\x06")
}

fn read_entry(archive: &mut ZipArchive<Cursor<&[u8]>>, name: &str) -> Option<String> {
    let file = archive.by_name(name).ok()?;
    if file.is_dir() {
        return None;
    }
    let mut bytes = Vec::new();
    file.take(MAX_ENTRY).read_to_end(&mut bytes).ok()?;
    Some(String::from_utf8_lossy(&bytes).into_owned())
}

fn is_metadata(name: &str) -> bool {
    let base = name.rsplit('/').next().unwrap_or(name);
    base.starts_with("metadata_") && base.ends_with(".json") && !name.starts_with("__MACOSX/")
}

fn text(value: &Value, key: &str) -> Option<String> {
    value
        .get(key)
        .and_then(Value::as_str)
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
}

/// The text under `## Notes` of a highlights file, up to the next heading.
fn notes_of(markdown: &str) -> Option<String> {
    let mut in_notes = false;
    let mut lines = Vec::new();
    for line in markdown.lines() {
        if line.starts_with('#') {
            in_notes = line
                .trim_start_matches('#')
                .trim()
                .eq_ignore_ascii_case("notes")
                && line.starts_with("## ");
            continue;
        }
        if in_notes {
            lines.push(line);
        }
    }
    let note = lines.join("\n").trim().to_string();
    (!note.is_empty()).then_some(note)
}

fn entry(archive: &mut ZipArchive<Cursor<&[u8]>>, item: &Value) -> Option<Entry> {
    let slug = text(item, "slug");
    let labels = item
        .get("labels")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(|l| match l {
            Value::String(s) => Some(s.trim().to_string()).filter(|s| !s.is_empty()),
            _ => text(l, "name"),
        })
        .collect();
    Some(Entry {
        url: text(item, "url")?,
        title: text(item, "title"),
        description: text(item, "description"),
        tags: labels,
        saved: text(item, "savedAt").and_then(|s| saved_from_iso(&s)),
        read: text(item, "state").is_some_and(|s| s.eq_ignore_ascii_case("archived")),
        html: slug
            .as_deref()
            .and_then(|s| read_entry(archive, &format!("content/{s}.html")))
            .filter(|h| !h.trim().is_empty()),
        note: slug
            .as_deref()
            .and_then(|s| read_entry(archive, &format!("highlights/{s}.md")))
            .and_then(|m| notes_of(&m)),
        ..Entry::default()
    })
}

/// The entries of an Omnivore export. A ZIP without a `metadata_*.json` is refused.
pub fn parse_zip(bytes: &[u8]) -> Result<Vec<Entry>, String> {
    let mut archive =
        ZipArchive::new(Cursor::new(bytes)).map_err(|e| format!("not a readable ZIP: {e}"))?;
    let mut names: Vec<String> = archive
        .file_names()
        .filter_map(Result::ok)
        .filter(|n| is_metadata(n))
        .map(String::from)
        .collect();
    names.sort();
    if names.is_empty() {
        return Err(NOT_OMNIVORE.into());
    }
    let mut entries = Vec::new();
    for name in names {
        let json = read_entry(&mut archive, &name).ok_or(format!("cannot read {name}"))?;
        let value: Value =
            serde_json::from_str(json.trim_start_matches('\u{feff}')).map_err(|_| NOT_OMNIVORE)?;
        let items = value.as_array().ok_or(NOT_OMNIVORE)?;
        entries.extend(items.iter().filter_map(|i| entry(&mut archive, i)));
    }
    Ok(entries)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    fn fixture() -> Vec<u8> {
        std::fs::read(
            std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
                .join("../fixtures/import/omnivore.zip"),
        )
        .unwrap()
    }

    fn zip_of(files: &[(&str, &str)]) -> Vec<u8> {
        let mut w = zip::ZipWriter::new(Cursor::new(Vec::new()));
        for (name, body) in files {
            w.start_file(*name, zip::write::SimpleFileOptions::default())
                .unwrap();
            w.write_all(body.as_bytes()).unwrap();
        }
        w.finish().unwrap().into_inner()
    }

    #[test]
    fn entries_carry_state_labels_date_content_and_notes() {
        let entries = parse_zip(&fixture()).unwrap();
        assert_eq!(entries.len(), 2);
        assert_eq!(entries[0].title.as_deref(), Some("Omnivore says farewell"));
        assert!(entries[0].read);
        assert_eq!(entries[0].tags, ["reading", "apps"]);
        assert_eq!(
            entries[0].saved.as_deref(),
            Some("2023-11-14T22:13:20+00:00")
        );
        assert!(entries[0].html.as_deref().unwrap().contains("<article>"));
        assert_eq!(
            entries[0].note.as_deref(),
            Some("Keep the export, it is the only copy.")
        );
        assert!(!entries[1].read && entries[1].note.is_none());
        assert!(entries[1].description.is_none());
        assert!(entries[1].html.is_some());
    }

    #[test]
    fn a_zip_without_metadata_is_refused_naming_the_formats() {
        let err = parse_zip(&zip_of(&[("readme.txt", "hi")])).unwrap_err();
        assert!(err.contains("not an Omnivore export"), "{err}");
        assert!(err.contains("Pocket") && err.contains("Wallabag"), "{err}");
        let err = parse_zip(&zip_of(&[("metadata_0.json", "{\"a\": 1}")])).unwrap_err();
        assert!(err.contains("not an Omnivore export"), "{err}");
        assert!(parse_zip(b"PK\x03\x04 garbage").is_err());
    }

    #[test]
    fn a_missing_content_file_leaves_the_entry_without_text() {
        let zip = zip_of(&[(
            "metadata_0.json",
            r#"[{"url":"https://a.test/","slug":"../../etc/passwd","labels":[{"name":"x"}]}]"#,
        )]);
        let e = parse_zip(&zip).unwrap();
        assert_eq!(e.len(), 1);
        assert!(e[0].html.is_none() && e[0].note.is_none());
        assert_eq!(e[0].tags, ["x"]);
    }

    #[test]
    fn notes_are_the_text_under_the_notes_heading() {
        assert_eq!(
            notes_of("## Highlights\n\n> q\n\n## Notes\n\nA\n\nB\n\n## More\n\nC").as_deref(),
            Some("A\n\nB")
        );
        assert!(notes_of("## Highlights\n\n> q").is_none());
        assert!(notes_of("## Notes\n\n").is_none());
    }
}
