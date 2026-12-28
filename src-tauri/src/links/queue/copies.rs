//! The copies of a note: what its `archive` list says, the files in `.archive/` and the changes
//! of the note.

use std::path::{Path, PathBuf};

use serde_yaml_ng::{Mapping, Value as Yaml};

use super::{Format, Job, MOVED, READER};
use crate::links::archive::{self, ARCHIVE_DIR};
use crate::links::cards::has_reader_text;
use crate::links::clip_impl::write_archive_bytes;
use crate::links::follow::{archive_dir, suffix_of};
use crate::links::{note, url};
use crate::vault::{frontmatter, meta::split_frontmatter};
use crate::write;

/// How often a frontmatter write is tried again when the note changed in between.
const WRITE_ATTEMPTS: usize = 3;

/// The frontmatter of a note as a mapping; `None` without one or when it is no mapping.
pub(super) fn frontmatter_of(text: &str) -> Option<Mapping> {
    let (yaml, _) = split_frontmatter(text.strip_prefix('\u{feff}').unwrap_or(text))?;
    serde_yaml_ng::from_str(yaml).ok()
}

/// The note of the job, where it was queued and still holding its URL; else [`MOVED`].
pub(super) fn note_in_place(job: &Job) -> Result<(PathBuf, String), String> {
    let path = job.root.join(&job.note);
    let text = std::fs::read_to_string(&path).map_err(|_| MOVED.to_string())?;
    let url =
        frontmatter_of(&text).and_then(|m| m.get("url").and_then(Yaml::as_str).map(url::normalize));
    if url.as_deref() != Some(job.url.as_str()) {
        return Err(MOVED.into());
    }
    Ok((path, text))
}

/// The file names in `archive` of the note; an error when it is no list of them.
fn archive_list(text: &str) -> Result<Vec<String>, String> {
    match frontmatter_of(text).and_then(|m| m.get("archive").cloned()) {
        None | Some(Yaml::Null) => Ok(Vec::new()),
        Some(Yaml::Sequence(items)) => items
            .iter()
            .map(|i| i.as_str().map(str::to_string))
            .collect::<Option<_>>()
            .ok_or_else(|| "archive of the note is not a list of file names".into()),
        Some(_) => Err("archive of the note is not a list".into()),
    }
}

/// What the copies in `archive` of a note say about its address.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum LinkKind {
    Page,
    /// A PDF or an image.
    File,
    /// The note lists no copy.
    Unknown,
}

/// The kind of link the note `text` holds, from the copies it lists and never from its body, which
/// the user edits. A clipped file is the only copy of its note, so an HTML copy or a screenshot
/// means a page. A PDF alone counts as the file unless `is_print` knows it: a render must not
/// replace it.
pub(super) fn link_kind(text: &str, is_print: impl Fn(&str) -> bool) -> LinkKind {
    let files = archive_list(text).unwrap_or_default();
    let suffixes: Vec<String> = files.iter().filter_map(|f| suffix_of(f)).collect();
    if suffixes.iter().any(|s| s.starts_with("file.")) {
        LinkKind::File
    } else if suffixes.iter().any(|s| s == "html" || s == "png") {
        LinkKind::Page
    } else if !suffixes.iter().any(|s| s == "pdf") {
        LinkKind::Unknown
    } else if files
        .iter()
        .filter(|f| suffix_of(f).as_deref() == Some("pdf"))
        .all(|f| is_print(f))
    {
        LinkKind::Page
    } else {
        LinkKind::File
    }
}

/// The name (in `.archive/`) of the copy `<name>.<suffix>` that the note lists; it may carry an
/// older name of the note.
fn listed_copy(text: &str, stem: &str, suffix: &str) -> Option<String> {
    let own = format!("{stem}.{suffix}");
    let names: Vec<String> = archive_list(text)
        .ok()?
        .into_iter()
        .filter_map(|entry| {
            let name = entry.strip_prefix(ARCHIVE_DIR)?.strip_prefix('/')?;
            let plain = !name.contains(['/', '\\']);
            let matches = name == own || suffix_of(&entry).as_deref() == Some(suffix);
            (plain && matches).then(|| name.to_string())
        })
        .collect();
    names
        .iter()
        .find(|name| **name == own)
        .or(names.first())
        .cloned()
}

fn stem_of(path: &Path) -> Result<&str, String> {
    path.file_stem()
        .and_then(|s| s.to_str())
        .ok_or_else(|| "the note has no name".into())
}

/// Whether the note still has an earlier copy of `format` on this device.
pub(super) fn has_old_copy(job: &Job, format: &str) -> bool {
    let Ok((path, text)) = note_in_place(job) else {
        return false;
    };
    let suffix = match (format, Format::from_setting(format)) {
        (READER, _) => return has_reader_text(&text),
        (archive::HTML, _) => "html",
        (_, Some(format)) => format.extension(),
        _ => return false,
    };
    let (Ok(stem), Some(dir)) = (stem_of(&path), path.parent()) else {
        return false;
    };
    listed_copy(&text, stem, suffix).is_some_and(|name| dir.join(ARCHIVE_DIR).join(name).is_file())
}

/// Stores the copy `<stem>.<suffix>` (temp file and rename). A copy the note lists is replaced in
/// place; else the file takes a free name, so that it never replaces the copy of another note, and
/// is named in `archive`. A note that is not where it was gets no file; a frontmatter write that
/// fails takes the new file back.
pub(super) fn store(job: &Job, suffix: &str, bytes: &[u8]) -> Result<(), String> {
    if bytes.is_empty() {
        return Err("the copy is empty".into());
    }
    let (path, text) = note_in_place(job)?;
    let stem = stem_of(&path)?;
    let dir = archive_dir(&job.root, &path)?;
    let listed = listed_copy(&text, stem, suffix);
    if let Some(name) = &listed {
        // Listed under an older name of the note, which another note has now: it may be theirs.
        let other = name
            .strip_suffix(&format!(".{suffix}"))
            .filter(|s| *s != stem)
            .is_some_and(|s| path.with_file_name(format!("{s}.md")).exists());
        if !other {
            return write_archive_bytes(&job.root, &dir.join(name), bytes);
        }
    }
    let name = std::iter::once(format!("{stem}.{suffix}"))
        .chain((2..).map(|n| format!("{stem} {n}.{suffix}")))
        .find(|name| !dir.join(name).exists())
        .ok_or("no free name for the copy")?;
    let file = dir.join(&name);
    write_archive_bytes(&job.root, &file, bytes)?;
    let entry = format!("{ARCHIVE_DIR}/{name}");
    let replaces = listed.map(|name| format!("{ARCHIVE_DIR}/{name}"));
    add_to_archive(job, &entry, replaces.as_deref()).inspect_err(|_| {
        let _ = std::fs::remove_file(&file);
    })
}

/// Adds `entry` to `archive` of the note, in place of `replaces`.
fn add_to_archive(job: &Job, entry: &str, replaces: Option<&str>) -> Result<(), String> {
    edit_note(job, |text| {
        let mut files = archive_list(text)?;
        if files.iter().any(|f| f == entry) {
            return Ok(None);
        }
        files.retain(|f| Some(f.as_str()) != replaces);
        files.push(entry.to_string());
        frontmatter::set_property(text, "archive", &serde_json::json!(files)).map(Some)
    })
}

/// Writes the reader text under `## Archive` unless the note has got one meanwhile.
pub(super) fn add_reader_text(job: &Job, markdown: &str) -> Result<(), String> {
    edit_note(job, |text| Ok(note::with_reader_text(text, markdown)))
}

/// Writes what `edit` makes of the note; `None` leaves it. A note that changed between the read
/// and the write (an edit in the app) is read again.
fn edit_note(
    job: &Job,
    edit: impl Fn(&str) -> Result<Option<String>, String>,
) -> Result<(), String> {
    let mut last = String::new();
    for _ in 0..WRITE_ATTEMPTS {
        let (path, text) = note_in_place(job)?;
        let Some(next) = edit(&text)? else {
            return Ok(());
        };
        let write_root = write::write_root(Some(&job.root), None, &path)?;
        match write::replace_text_file(&write_root, &path, &text, &next) {
            Ok(()) => return Ok(()),
            Err(e) => last = e,
        }
    }
    Err(last)
}
