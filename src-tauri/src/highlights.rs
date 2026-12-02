//! Highlights of a book, a saved link or a PDF (#822, ADR 0015): one Markdown file per highlight in
//! `.nixe/highlights/<readable name>-<FNV-1a of key>/<id>.md` of the vault, the key being
//! `<root name>:<path relative to root>` of the source, as for the reading position (`reading.rs`).
//! One file per highlight, so two devices that each add one never conflict in Git; the source itself
//! is never changed. A damaged file stays on disk and is skipped, never an error of `list`.
//!
//! The file: frontmatter (`type: highlight`, `kind`, `root`, `path`, `created` and the anchor keys of
//! the kind), then the quote as the leading block quote, then the optional comment.

use std::fs;
use std::io::{ErrorKind, Write};
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

/// Upper bound of one highlight file; a quote and its comment are a few kilobytes.
pub const MAX_BYTES: usize = 256 * 1024;

/// The kind of source a highlight marks.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Kind {
    Epub,
    Link,
    Pdf,
}

/// A highlight as the frontend sends it to `add`: the source, the anchor of its kind, the quote and
/// the comment. The id and the time are given by `add`.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NewHighlight {
    pub kind: Option<Kind>,
    pub root: String,
    pub path: String,
    /// EPUB CFI (`epub`).
    #[serde(default)]
    pub cfi: Option<String>,
    /// The URL of the saved page (`link`).
    #[serde(default)]
    pub url: Option<String>,
    /// 1-based page (`pdf`).
    #[serde(default)]
    pub page: Option<u32>,
    /// The text before the quote (text quote anchor of `link` and `pdf`).
    #[serde(default)]
    pub prefix: Option<String>,
    /// The text after the quote.
    #[serde(default)]
    pub suffix: Option<String>,
    pub quote: String,
    #[serde(default)]
    pub comment: String,
}

/// A stored highlight.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Highlight {
    pub id: String,
    pub kind: Kind,
    pub root: String,
    pub path: String,
    /// ISO 8601 with offset.
    pub created: String,
    pub cfi: Option<String>,
    pub url: Option<String>,
    pub page: Option<u32>,
    pub prefix: Option<String>,
    pub suffix: Option<String>,
    pub quote: String,
    pub comment: String,
}

/// The frontmatter of a highlight file, in the order it is written.
#[derive(Debug, Serialize, Deserialize)]
struct Front {
    #[serde(rename = "type")]
    kind_of_file: String,
    kind: Kind,
    root: String,
    path: String,
    created: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    cfi: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    url: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    page: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    prefix: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    suffix: Option<String>,
}

/// `.nixe/highlights/` of the vault.
fn base(vault: &Path) -> PathBuf {
    vault.join(".nixe").join("highlights")
}

/// The key of a source: `<root name>:<path relative to root>`.
pub fn key(root: &str, path: &str) -> String {
    format!("{root}:{path}")
}

/// The folder of the highlights of the source `root`/`path`; the name never leaves `base`.
fn folder_of(vault: &Path, root: &str, path: &str) -> Result<PathBuf, String> {
    if root.trim().is_empty() || path.trim().is_empty() {
        return Err("no source".into());
    }
    Ok(base(vault).join(crate::reading::stem(&key(root, path))))
}

/// `<UTC YYYYMMDDTHHMMSSZ>-<6 lowercase hex>`; anything else (a separator, `..`) is no id.
pub fn valid_id(id: &str) -> bool {
    let b = id.as_bytes();
    b.len() == 23
        && b[..8].iter().all(u8::is_ascii_digit)
        && b[8] == b'T'
        && b[9..15].iter().all(u8::is_ascii_digit)
        && b[15] == b'Z'
        && b[16] == b'-'
        && b[17..]
            .iter()
            .all(|c| c.is_ascii_digit() || (b'a'..=b'f').contains(c))
}

fn new_id() -> String {
    use std::hash::{BuildHasher, Hasher};
    let now = chrono::Utc::now();
    let mut hasher = std::collections::hash_map::RandomState::new().build_hasher();
    hasher.write_i64(now.timestamp_nanos_opt().unwrap_or_default());
    format!(
        "{}-{:06x}",
        now.format("%Y%m%dT%H%M%SZ"),
        hasher.finish() & 0xff_ffff
    )
}

fn normalize(text: &str) -> String {
    text.replace("\r\n", "\n")
}

/// The text of the file of `h`.
fn render(h: &Highlight) -> Result<String, String> {
    let front = Front {
        kind_of_file: "highlight".into(),
        kind: h.kind,
        root: h.root.clone(),
        path: h.path.clone(),
        created: h.created.clone(),
        cfi: h.cfi.clone(),
        url: h.url.clone(),
        page: h.page,
        prefix: h.prefix.clone(),
        suffix: h.suffix.clone(),
    };
    let yaml = serde_yaml_ng::to_string(&front).map_err(|e| e.to_string())?;
    let yaml = yaml.strip_prefix("---\n").unwrap_or(&yaml);
    let mut text = format!("---\n{yaml}---\n\n");
    for line in h.quote.split('\n') {
        if line.is_empty() {
            text.push_str(">\n");
        } else {
            text.push_str("> ");
            text.push_str(line);
            text.push('\n');
        }
    }
    if !h.comment.is_empty() {
        text.push('\n');
        text.push_str(&h.comment);
        text.push('\n');
    }
    if text.len() > MAX_BYTES {
        return Err("highlight too large".into());
    }
    Ok(text)
}

/// The highlight `id` from the text of its file; `None` for a damaged file: no frontmatter, YAML
/// that does not parse, a missing key, an anchor that does not fit the kind, no quote, or a Git
/// conflict marker.
fn parse(id: &str, text: &str) -> Option<Highlight> {
    let text = normalize(text);
    if text.lines().any(|l| l.starts_with("<<<<<<<")) {
        return None;
    }
    let rest = text.strip_prefix("---\n")?;
    let end = rest.find("\n---\n")?;
    let front: Front = serde_yaml_ng::from_str(&rest[..end + 1]).ok()?;
    if front.kind_of_file != "highlight"
        || front.root.is_empty()
        || front.path.is_empty()
        || front.created.is_empty()
    {
        return None;
    }
    let body = rest[end + 5..].trim_start_matches('\n');
    let mut quote = Vec::new();
    let mut lines = body.split('\n').peekable();
    while let Some(line) = lines.next_if(|l| l.starts_with('>')) {
        let line = &line[1..];
        quote.push(line.strip_prefix(' ').unwrap_or(line));
    }
    let quote = quote.join("\n");
    if quote.trim().is_empty() {
        return None;
    }
    let comment = lines.collect::<Vec<_>>().join("\n");
    let h = Highlight {
        id: id.to_string(),
        kind: front.kind,
        root: front.root,
        path: front.path,
        created: front.created,
        cfi: front.cfi,
        url: front.url,
        page: front.page,
        prefix: front.prefix,
        suffix: front.suffix,
        quote,
        comment: comment.trim_matches('\n').to_string(),
    };
    anchored(&h).then_some(h)
}

/// The highlight `id` from the text of its file, for the index (#828); `None` for a damaged file.
pub fn parse_file(id: &str, text: &str) -> Option<Highlight> {
    parse(id, text)
}

/// Whether `h` carries the anchor of its kind.
fn anchored(h: &Highlight) -> bool {
    let set = |v: &Option<String>| v.as_deref().is_some_and(|s| !s.trim().is_empty());
    match h.kind {
        Kind::Epub => set(&h.cfi),
        Kind::Link => set(&h.url),
        Kind::Pdf => h.page.is_some_and(|p| p >= 1),
    }
}

/// Reads one highlight file; `None` when it is missing, a link, too large or damaged.
fn read_file(file: &Path) -> Option<Highlight> {
    let meta = fs::symlink_metadata(file).ok()?;
    if !meta.is_file() || meta.len() > MAX_BYTES as u64 {
        return None;
    }
    let id = file.file_stem()?.to_str()?;
    if !valid_id(id) || file.extension()? != "md" {
        return None;
    }
    parse(id, &fs::read_to_string(file).ok()?)
}

/// The highlight folders of the vault (no links).
fn folders(vault: &Path) -> Vec<PathBuf> {
    let Ok(entries) = fs::read_dir(base(vault)) else {
        return Vec::new();
    };
    let mut dirs: Vec<PathBuf> = entries
        .flatten()
        .filter(|e| e.file_type().is_ok_and(|t| t.is_dir()))
        .map(|e| e.path())
        .collect();
    dirs.sort();
    dirs
}

/// The readable highlights of one folder.
fn read_folder(dir: &Path) -> Vec<Highlight> {
    let Ok(entries) = fs::read_dir(dir) else {
        return Vec::new();
    };
    entries
        .flatten()
        .filter_map(|e| read_file(&e.path()))
        .collect()
}

/// The file of the highlight `id`, wherever its source is.
fn file_of_id(vault: &Path, id: &str) -> Result<Option<PathBuf>, String> {
    if !valid_id(id) {
        return Err(format!("not a highlight id: {id}"));
    }
    Ok(folders(vault)
        .into_iter()
        .map(|dir| dir.join(format!("{id}.md")))
        .find(|f| fs::symlink_metadata(f).is_ok_and(|m| m.is_file())))
}

/// Writes `text` to `.<name>.nixe-tmp` next to `target` and moves it into place. With `replace`
/// false an existing `target` is never overwritten: the error kind is then `AlreadyExists`.
fn write_atomic(target: &Path, text: &str, replace: bool) -> std::io::Result<()> {
    let dir = target.parent().ok_or(ErrorKind::NotFound)?;
    let name = target.file_name().ok_or(ErrorKind::NotFound)?;
    let tmp = dir.join(format!(".{}.nixe-tmp", name.to_string_lossy()));
    let result = (|| {
        let mut file = fs::File::create(&tmp)?;
        file.write_all(text.as_bytes())?;
        file.sync_all()?;
        drop(file);
        if replace {
            return fs::rename(&tmp, target);
        }
        // A hard link never replaces an existing file; where links are not supported the check
        // before the rename is the fallback.
        match fs::hard_link(&tmp, target) {
            Ok(()) => fs::remove_file(&tmp),
            Err(e) if e.kind() == ErrorKind::AlreadyExists => Err(e),
            Err(_) if target.exists() => Err(ErrorKind::AlreadyExists.into()),
            Err(_) => fs::rename(&tmp, target),
        }
    })();
    if result.is_err() {
        let _ = fs::remove_file(&tmp);
    }
    result
}

/// Adds a highlight of `new` with a fresh id and the current time and returns it. Refuses a missing
/// source, a missing quote, an anchor that does not fit the kind and a file over [`MAX_BYTES`].
pub fn add(vault: &Path, new: NewHighlight) -> Result<Highlight, String> {
    let kind = new.kind.ok_or("no kind")?;
    let dir = folder_of(vault, &new.root, &new.path)?;
    let quote = normalize(&new.quote).trim_matches('\n').to_string();
    if quote.trim().is_empty() {
        return Err("no quote".into());
    }
    let mut h = Highlight {
        id: String::new(),
        kind,
        root: new.root,
        path: new.path,
        created: chrono::Local::now().to_rfc3339_opts(chrono::SecondsFormat::Secs, false),
        cfi: new.cfi,
        url: new.url,
        page: new.page,
        prefix: new.prefix,
        suffix: new.suffix,
        quote,
        comment: normalize(&new.comment).trim_matches('\n').to_string(),
    };
    // Only the anchor keys of the kind are stored.
    match kind {
        Kind::Epub => (h.url, h.page, h.prefix, h.suffix) = (None, None, None, None),
        Kind::Link => (h.cfi, h.page) = (None, None),
        Kind::Pdf => (h.cfi, h.url) = (None, None),
    }
    if !anchored(&h) {
        return Err(format!("no anchor for a highlight of kind {kind:?}"));
    }
    // Checked before the folder is made, so a refused highlight leaves nothing behind.
    h.id = new_id();
    render(&h)?;
    fs::create_dir_all(&dir).map_err(|e| format!("{}: {e}", dir.display()))?;
    for attempt in 0..8 {
        if attempt > 0 {
            h.id = new_id();
        }
        let text = render(&h)?;
        let target = dir.join(format!("{}.md", h.id));
        match write_atomic(&target, &text, false) {
            Ok(()) => return Ok(h),
            Err(e) if e.kind() == ErrorKind::AlreadyExists => continue,
            Err(e) => return Err(format!("{}: {e}", target.display())),
        }
    }
    Err("no free highlight id".into())
}

/// The highlights of the source `root`/`path`, oldest first; with `url` also the link highlights
/// stored with that URL under another path (the link note was moved or renamed). Damaged files are
/// skipped.
pub fn list(vault: &Path, root: &str, path: &str, url: Option<&str>) -> Vec<Highlight> {
    let Ok(dir) = folder_of(vault, root, path) else {
        return Vec::new();
    };
    let mut found: Vec<Highlight> = read_folder(&dir)
        .into_iter()
        .filter(|h| h.root == root && h.path == path)
        .collect();
    if let Some(url) = url.filter(|u| !u.trim().is_empty()) {
        for other in folders(vault).into_iter().filter(|d| *d != dir) {
            found.extend(
                read_folder(&other)
                    .into_iter()
                    .filter(|h| h.kind == Kind::Link && h.url.as_deref() == Some(url)),
            );
        }
    }
    found.sort_by(|a, b| a.id.cmp(&b.id));
    found.dedup_by(|a, b| a.id == b.id);
    found
}

/// The highlight `id`; `None` when there is none or its file is damaged.
pub fn get(vault: &Path, id: &str) -> Result<Option<Highlight>, String> {
    Ok(file_of_id(vault, id)?.and_then(|f| read_file(&f)))
}

/// Replaces the comment of the highlight `id` and returns it; the rest of the file is kept.
pub fn set_comment(vault: &Path, id: &str, comment: &str) -> Result<Highlight, String> {
    let file = file_of_id(vault, id)?.ok_or_else(|| format!("no highlight {id}"))?;
    let mut h = read_file(&file).ok_or_else(|| format!("damaged highlight {id}"))?;
    h.comment = normalize(comment).trim_matches('\n').to_string();
    let text = render(&h)?;
    write_atomic(&file, &text, true).map_err(|e| format!("{}: {e}", file.display()))?;
    Ok(h)
}

/// Deletes the file of the highlight `id` (Git history keeps it); an empty folder goes with it.
pub fn remove(vault: &Path, id: &str) -> Result<(), String> {
    let file = file_of_id(vault, id)?.ok_or_else(|| format!("no highlight {id}"))?;
    fs::remove_file(&file).map_err(|e| format!("{}: {e}", file.display()))?;
    if let Some(dir) = file.parent() {
        let _ = fs::remove_dir(dir);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_dir::TestDir;

    fn tmp(name: &str) -> TestDir {
        TestDir::new(&format!("nixe-highlights-{name}-"))
    }

    fn epub(quote: &str, comment: &str) -> NewHighlight {
        NewHighlight {
            kind: Some(Kind::Epub),
            root: "Books".into(),
            path: "a/b.epub".into(),
            cfi: Some("epubcfi(/6/4[chap01]!/4/2[p:1],/1:0,/1:12)".into()),
            quote: quote.into(),
            comment: comment.into(),
            ..Default::default()
        }
    }

    fn link(path: &str, url: &str) -> NewHighlight {
        NewHighlight {
            kind: Some(Kind::Link),
            root: "Notes".into(),
            path: path.into(),
            url: Some(url.into()),
            prefix: Some("before ".into()),
            suffix: Some(" after".into()),
            quote: "the quote".into(),
            ..Default::default()
        }
    }

    /// Highlights of the same second are listed in the order of their ids.
    fn sorted(mut list: Vec<Highlight>) -> Vec<Highlight> {
        list.sort_by(|a, b| a.id.cmp(&b.id));
        list
    }

    fn files(dir: &Path) -> Vec<String> {
        let mut names: Vec<String> = fs::read_dir(dir)
            .unwrap()
            .map(|e| e.unwrap().file_name().into_string().unwrap())
            .collect();
        names.sort();
        names
    }

    #[test]
    fn a_highlight_reads_back_the_same() {
        let vault = tmp("round");
        let quote = "First line: \"quoted\"\n\n  indented: with 'colons'\n> nested";
        let comment = "A comment\nover: two lines\n\n> and a quote of its own";
        let added = add(&vault, epub(quote, comment)).unwrap();
        assert!(valid_id(&added.id), "{}", added.id);
        assert_eq!(added.quote, quote);
        assert_eq!(added.comment, comment);
        assert_eq!(get(&vault, &added.id).unwrap(), Some(added.clone()));
        assert_eq!(list(&vault, "Books", "a/b.epub", None), vec![added.clone()]);
        let dir = folder_of(&vault, "Books", "a/b.epub").unwrap();
        assert!(dir
            .file_name()
            .unwrap()
            .to_str()
            .unwrap()
            .starts_with("b.epub-"));
        assert_eq!(files(&dir), vec![format!("{}.md", added.id)]);
        let text = fs::read_to_string(dir.join(format!("{}.md", added.id))).unwrap();
        assert!(
            text.starts_with("---\ntype: highlight\nkind: epub\n"),
            "{text}"
        );
        assert!(text.contains("\n> First line"), "{text}");
        assert!(!text.contains("url:") && !text.contains("page:"), "{text}");
    }

    #[test]
    fn frontmatter_values_with_quotes_colons_and_newlines_read_back() {
        let vault = tmp("yaml");
        let mut new = link("Links/a: \"b\".md", "https://example.com/a?b=c#d");
        new.root = "My: Root".into();
        new.prefix = Some("ends with: \n".into());
        new.suffix = Some(" '#start' - [x]".into());
        let pdf = NewHighlight {
            kind: Some(Kind::Pdf),
            root: "Papers".into(),
            path: "doc.pdf".into(),
            page: Some(3),
            prefix: Some("---".into()),
            suffix: None,
            quote: "q".into(),
            ..Default::default()
        };
        for new in [new, pdf] {
            let added = add(&vault, new).unwrap();
            assert_eq!(get(&vault, &added.id).unwrap(), Some(added));
        }
    }

    #[test]
    fn a_highlight_without_its_anchor_or_quote_is_refused() {
        let vault = tmp("refuse");
        let mut no_cfi = epub("q", "");
        no_cfi.cfi = None;
        let mut no_url = link("a.md", "x");
        no_url.url = Some(" ".into());
        let no_page = NewHighlight {
            kind: Some(Kind::Pdf),
            root: "P".into(),
            path: "a.pdf".into(),
            page: Some(0),
            quote: "q".into(),
            ..Default::default()
        };
        let mut no_kind = epub("q", "");
        no_kind.kind = None;
        let mut no_path = epub("q", "");
        no_path.path = " ".into();
        let big = epub(&"x".repeat(MAX_BYTES), "");
        for new in [
            no_cfi,
            no_url,
            no_page,
            no_kind,
            no_path,
            epub(" \n", ""),
            big,
        ] {
            assert!(add(&vault, new.clone()).is_err(), "{new:?}");
        }
        assert!(!vault.join(".nixe").exists());
    }

    #[test]
    fn set_comment_and_remove_touch_only_the_named_highlight() {
        let vault = tmp("edit");
        let a = add(&vault, epub("a", "old")).unwrap();
        let b = add(&vault, epub("b", "")).unwrap();
        let changed = set_comment(&vault, &a.id, "new\ncomment\n").unwrap();
        assert_eq!(changed.comment, "new\ncomment");
        assert_eq!(get(&vault, &a.id).unwrap(), Some(changed.clone()));
        assert_eq!(get(&vault, &b.id).unwrap(), Some(b.clone()));
        let cleared = set_comment(&vault, &a.id, "").unwrap();
        assert_eq!(get(&vault, &a.id).unwrap().unwrap().comment, "");
        assert_eq!(cleared.quote, "a");
        remove(&vault, &a.id).unwrap();
        assert_eq!(get(&vault, &a.id).unwrap(), None);
        assert_eq!(list(&vault, "Books", "a/b.epub", None), vec![b.clone()]);
        assert!(remove(&vault, &a.id).is_err());
        assert!(set_comment(&vault, &a.id, "x").is_err());
        remove(&vault, &b.id).unwrap();
        assert!(folders(&vault).is_empty(), "the empty folder is removed");
    }

    #[test]
    fn add_never_overwrites_and_leaves_no_temp_file() {
        let vault = tmp("new");
        let dir = folder_of(&vault, "Books", "a/b.epub").unwrap();
        fs::create_dir_all(&dir).unwrap();
        let target = dir.join("20260101T000000Z-abcdef.md");
        fs::write(&target, "mine").unwrap();
        let err = write_atomic(&target, "other", false).unwrap_err();
        assert_eq!(err.kind(), ErrorKind::AlreadyExists);
        assert_eq!(fs::read_to_string(&target).unwrap(), "mine");
        let ids: Vec<_> = (0..5)
            .map(|i| add(&vault, epub(&format!("q{i}"), "")).unwrap().id)
            .collect();
        let mut unique = ids.clone();
        unique.sort();
        unique.dedup();
        assert_eq!(unique.len(), 5, "{ids:?}");
        assert!(files(&dir).iter().all(|f| !f.starts_with('.')));
        assert_eq!(files(&dir).len(), 6);
    }

    #[test]
    fn a_damaged_file_stays_and_is_skipped() {
        let vault = tmp("damaged");
        let good = add(&vault, epub("good", "")).unwrap();
        let dir = folder_of(&vault, "Books", "a/b.epub").unwrap();
        let text = fs::read_to_string(dir.join(format!("{}.md", good.id))).unwrap();
        let conflict = text.replace(
            "> good\n",
            "<<<<<<< HEAD\n> good\n=======\n> other\n>>>>>>> theirs\n",
        );
        let damaged = [
            "".to_string(),
            "no frontmatter".into(),
            "---\ntype: highlight\nkind: epub\n".into(),
            "---\n: : :\n---\n> q\n".into(),
            text.replace("type: highlight", "type: note"),
            text.replace("kind: epub", "kind: video"),
            text.replace("> good\n", ""),
            text.replace("cfi:", "cfx:"),
            conflict,
        ];
        let mut names = Vec::new();
        for (i, bad) in damaged.iter().enumerate() {
            let name = format!("2026010{}T000000Z-00000{i}.md", i % 9 + 1);
            fs::write(dir.join(&name), bad).unwrap();
            names.push(name);
        }
        fs::write(dir.join("20260101T000000Z-ffffff.md"), [0xff, 0xfe, 0]).unwrap();
        fs::write(dir.join("not-an-id.md"), &text).unwrap();
        fs::create_dir(dir.join("20260101T000000Z-eeeeee.md")).unwrap();
        assert_eq!(list(&vault, "Books", "a/b.epub", None), vec![good.clone()]);
        for name in &names {
            assert!(dir.join(name).exists(), "{name} is left on disk");
            let id = name.trim_end_matches(".md");
            assert_eq!(get(&vault, id).unwrap(), None, "{name}");
            assert!(set_comment(&vault, id, "x").is_err(), "{name}");
        }
        assert_eq!(fs::read_to_string(dir.join(&names[0])).unwrap(), "");
    }

    #[test]
    fn an_id_or_source_cannot_leave_the_folder() {
        let vault = tmp("escape");
        let outside = vault.join(".nixe/x.md");
        fs::create_dir_all(vault.join(".nixe/highlights/a")).unwrap();
        fs::write(&outside, "keep").unwrap();
        for id in [
            "../x",
            "../../x",
            "..",
            "a/20260101T000000Z-abcdef",
            "20260101T000000Z-abcdef/../../x",
            "20260101T000000Z-ABCDEF",
            "20260101T000000Z-abcdef.md",
            "",
        ] {
            assert!(get(&vault, id).is_err(), "{id}");
            assert!(set_comment(&vault, id, "x").is_err(), "{id}");
            assert!(remove(&vault, id).is_err(), "{id}");
        }
        assert_eq!(fs::read_to_string(&outside).unwrap(), "keep");
        for (root, path) in [
            ("..", "../../x"),
            ("V", "../../../etc/passwd"),
            ("a/..", "\\..\\b"),
        ] {
            let mut new = epub("q", "");
            (new.root, new.path) = (root.into(), path.into());
            let added = add(&vault, new).unwrap();
            let file = file_of_id(&vault, &added.id).unwrap().unwrap();
            assert_eq!(file.parent().unwrap().parent().unwrap(), base(&vault));
            assert_eq!(list(&vault, root, path, None), vec![added]);
        }
    }

    #[test]
    fn a_link_highlight_is_found_by_its_url_after_a_move() {
        let vault = tmp("moved");
        let url = "https://example.com/article";
        let old = add(&vault, link("Links/Old name.md", url)).unwrap();
        let other = add(&vault, link("Links/Other.md", "https://example.com/other")).unwrap();
        let mut pdf = link("Links/Old name.md", url);
        pdf.kind = Some(Kind::Pdf);
        pdf.page = Some(1);
        pdf.path = "x.pdf".into();
        add(&vault, pdf).unwrap();
        let new = add(&vault, link("Links/New name.md", url)).unwrap();
        assert_eq!(
            list(&vault, "Notes", "Links/New name.md", None),
            vec![new.clone()]
        );
        assert_eq!(
            list(&vault, "Notes", "Links/New name.md", Some(url)),
            sorted(vec![old, new])
        );
        assert_eq!(
            list(
                &vault,
                "Notes",
                "Links/Other.md",
                Some("https://example.com/other")
            ),
            vec![other]
        );
    }

    #[test]
    fn a_vault_without_highlights_lists_none() {
        assert!(list(&tmp("none"), "V", "a.epub", Some("u")).is_empty());
        assert!(list(Path::new("/nonexistent-nixe"), "V", "a.epub", None).is_empty());
        assert!(list(&tmp("none2"), "", "", None).is_empty());
        assert_eq!(get(&tmp("none3"), "20260101T000000Z-abcdef").unwrap(), None);
    }

    #[test]
    fn two_branches_that_each_add_a_highlight_merge_without_conflict() {
        use git2::{Repository, Signature};
        let dir = tmp("git");
        let (one, two) = (dir.join("one"), dir.join("two"));
        let repo = Repository::init(&one).unwrap();
        let sig = Signature::now("Nixe", "nixe@localhost").unwrap();
        fs::write(one.join("Home.md"), "# Home\n").unwrap();
        add(&one, epub("first", "")).unwrap();
        let mut index = repo.index().unwrap();
        index
            .add_all(["*"], git2::IndexAddOption::DEFAULT, None)
            .unwrap();
        let tree = repo.find_tree(index.write_tree().unwrap()).unwrap();
        repo.commit(Some("HEAD"), &sig, &sig, "base", &tree, &[])
            .unwrap();
        Repository::clone(one.to_str().unwrap(), &two).unwrap();

        let a = add(&one, epub("from one", "")).unwrap();
        crate::gitsync::commit_all(&one, "one").unwrap();
        let b = add(&two, epub("from two", "a comment")).unwrap();
        crate::gitsync::commit_all(&two, "two").unwrap();

        let repo_two = Repository::open(&two).unwrap();
        repo_two
            .find_remote("origin")
            .unwrap()
            .fetch(&["HEAD:refs/remotes/origin/one"], None, None)
            .unwrap();
        let ours = repo_two.head().unwrap().peel_to_commit().unwrap();
        let theirs = repo_two
            .find_reference("refs/remotes/origin/one")
            .unwrap()
            .peel_to_commit()
            .unwrap();
        let mut merged = repo_two.merge_commits(&ours, &theirs, None).unwrap();
        assert!(!merged.has_conflicts());
        let tree = repo_two
            .find_tree(merged.write_tree_to(&repo_two).unwrap())
            .unwrap();
        let folder = folder_of(&two, "Books", "a/b.epub").unwrap();
        let rel = folder.strip_prefix(&two).unwrap();
        for id in [&a.id, &b.id] {
            assert!(
                tree.get_path(&rel.join(format!("{id}.md"))).is_ok(),
                "{id} in the merge"
            );
        }
        repo_two
            .checkout_tree(
                &repo_two.find_object(tree.id(), None).unwrap(),
                Some(git2::build::CheckoutBuilder::new().force()),
            )
            .unwrap();
        let quotes: Vec<_> = list(&two, "Books", "a/b.epub", None)
            .into_iter()
            .map(|h| h.quote)
            .collect();
        assert_eq!(quotes.len(), 3, "{quotes:?}");
        assert!(
            quotes.contains(&"from one".to_string()) && quotes.contains(&"from two".to_string())
        );
    }
}
