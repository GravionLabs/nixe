//! Link resolution by Obsidian's rules. Mirrors `wikilink-resolver.ts`.

use std::collections::HashMap;
use std::path::{Component, Path};

use unicode_normalization::UnicodeNormalization;

/// A wikilink target split into note, heading and block id.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LinkTarget {
    /// Note part without heading/block; empty for a link to the current note (`[[#Heading]]`).
    pub note: String,
    /// `[[Note#Heading]]`
    pub heading: Option<String>,
    /// `[[Note#^block]]`
    pub block: Option<String>,
}

/// Splits the target of a wikilink (without alias) into note, heading and block id.
pub fn parse_target(target: &str) -> LinkTarget {
    let (note, fragment) = match target.find('#') {
        Some(i) => (&target[..i], target[i + 1..].trim()),
        None => (target, ""),
    };
    let note = note.trim().replace('\\', "/");
    let note = note.trim_start_matches('/').to_string();
    if let Some(block) = fragment.strip_prefix('^') {
        return LinkTarget {
            note,
            heading: None,
            block: non_empty(block),
        };
    }
    LinkTarget {
        note,
        heading: non_empty(fragment),
        block: None,
    }
}

fn non_empty(s: &str) -> Option<String> {
    (!s.is_empty()).then(|| s.to_string())
}

const MARKDOWN_EXTENSIONS: &[&str] = &[".md", ".markdown", ".mdown", ".mkd", ".mdx"];

/// True for paths with a Markdown extension (case-insensitive).
pub fn is_markdown_path(path: &str) -> bool {
    let base = path.trim_end_matches('/');
    let base = base.rsplit('/').next().unwrap_or(base);
    match base.rfind('.') {
        Some(i) if i > 0 => MARKDOWN_EXTENSIONS.contains(&base[i..].to_lowercase().as_str()),
        _ => false,
    }
}

/// Maps a wikilink target to a path in `files` (vault-relative, forward slashes): an exact
/// relative path first, then a unique basename anywhere in the vault; case-insensitive, names
/// compared in NFC. Returns the path as stored, `None` when the target is missing or ambiguous.
pub fn resolve_link<S: AsRef<str>>(target: &str, files: &[S]) -> Option<String> {
    Resolver::new(files).resolve(target)
}

/// The key paths are compared by ignoring case: lowercased, then NFC (a file name may be
/// stored decomposed, a link is usually typed composed).
pub(super) fn fold(path: &str) -> String {
    path.to_lowercase().nfc().collect()
}

fn nfc(path: &str) -> String {
    path.nfc().collect()
}

/// `resolve_link` with the file list indexed once, for resolving many links against one vault.
pub struct Resolver {
    files: Vec<String>,
    /// NFC path to the files with that path.
    exact: HashMap<String, Vec<usize>>,
    /// Folded path (`fold`) to the files with that path.
    lower: HashMap<String, Vec<usize>>,
    /// Folded tail after each `/` to the files ending with it.
    tails: HashMap<String, Vec<usize>>,
}

impl Resolver {
    /// The files the targets are resolved against, in the order they were given.
    pub fn files(&self) -> &[String] {
        &self.files
    }

    pub fn new<S: AsRef<str>>(files: &[S]) -> Self {
        let files: Vec<String> = files.iter().map(|f| f.as_ref().to_string()).collect();
        let mut exact: HashMap<String, Vec<usize>> = HashMap::new();
        let mut lower: HashMap<String, Vec<usize>> = HashMap::new();
        let mut tails: HashMap<String, Vec<usize>> = HashMap::new();
        for (i, f) in files.iter().enumerate() {
            exact.entry(nfc(f)).or_default().push(i);
            let l = fold(f);
            for (pos, _) in l.match_indices('/') {
                tails.entry(l[pos + 1..].to_string()).or_default().push(i);
            }
            lower.entry(l).or_default().push(i);
        }
        Resolver {
            files,
            exact,
            lower,
            tails,
        }
    }

    /// Same result as `resolve_link(target, files)`. For callers without a source note: no
    /// relative path, and an ambiguous name resolves to nothing.
    pub fn resolve(&self, target: &str) -> Option<String> {
        let note = parse_target(target).note;
        if note.is_empty() {
            return None;
        }
        self.find(&note, None)
    }

    /// The target of a wikilink written in the note `source` (vault-relative): a path starting
    /// with `./` or `../` resolves against the folder of `source` only; any other target as
    /// `resolve` does, except that an ambiguous name resolves to the file nearest to `source`.
    pub fn resolve_from(&self, source: &str, target: &str) -> Option<String> {
        let note = parse_target(target).note;
        if note.is_empty() {
            return None;
        }
        if is_relative(&note) {
            return self.at_path(&join(source, &note)?, source);
        }
        self.find(&note, Some(source))
    }

    /// The target of a Markdown link path (already percent-decoded, without `#fragment`) written
    /// in the note `source`: a leading `/` starts at the vault root; any other path is relative
    /// to the folder of `source` first, so a sibling wins over a note of the same name elsewhere.
    /// A path without `./` or `../` that names no file there falls back to `resolve_from`.
    pub fn resolve_markdown_from(&self, source: &str, path: &str) -> Option<String> {
        let unified = path.trim().replace('\\', "/");
        if unified.starts_with('/') {
            return self.resolve_from(source, &unified);
        }
        if let Some(found) = join(source, &unified).and_then(|p| self.at_path(&p, source)) {
            return Some(found);
        }
        if is_relative(&unified) {
            return None;
        }
        self.resolve_from(source, &unified)
    }

    /// The file at the vault path `path` (with `.md` added for a name without a Markdown
    /// extension), exact first, then ignoring case.
    fn at_path(&self, path: &str, source: &str) -> Option<String> {
        let names = candidate_names(path);
        for name in &names {
            if let Some(hits) = self.exact.get(&nfc(name)) {
                return self.pick_exact(name, hits, Some(source));
            }
        }
        names.iter().find_map(|name| {
            let hits = self.lower.get(&fold(name))?;
            self.pick(hits, Some(source))
        })
    }

    /// An exact path first, then the path ignoring case, then the path or basename anywhere.
    /// More than one match: the nearest to `source`, or nothing without one.
    fn find(&self, note: &str, source: Option<&str>) -> Option<String> {
        let names = candidate_names(note);
        for name in &names {
            if let Some(hits) = self.exact.get(&nfc(name)) {
                return self.pick_exact(name, hits, source);
            }
        }
        for name in &names {
            let lower = fold(name);
            for map in [&self.lower, &self.tails] {
                match map.get(&lower) {
                    Some(hits) if !hits.is_empty() => return self.pick(hits, source),
                    _ => {}
                }
            }
        }
        None
    }

    /// Of the files whose path equals `name` in NFC, the byte-identical one, else as `pick`.
    fn pick_exact(&self, name: &str, hits: &[usize], source: Option<&str>) -> Option<String> {
        match hits.iter().find(|&&i| self.files[i] == name) {
            Some(&i) => Some(self.files[i].clone()),
            None => self.pick(hits, source),
        }
    }

    /// The only hit; of several, the one nearest to `source` when no other is as near.
    fn pick(&self, hits: &[usize], source: Option<&str>) -> Option<String> {
        if let [only] = hits {
            return Some(self.files[*only].clone());
        }
        let source = source?;
        let mut by_distance: Vec<(usize, &str)> = hits
            .iter()
            .map(|&i| (distance(source, &self.files[i]), self.files[i].as_str()))
            .collect();
        by_distance.sort_unstable();
        match by_distance.as_slice() {
            [(a, best), (b, _), ..] if a < b => Some(best.to_string()),
            _ => None,
        }
    }
}

/// `note.md` and `note` for a name without a Markdown extension, else the name alone.
fn candidate_names(note: &str) -> Vec<String> {
    if is_markdown_path(note) {
        vec![note.to_string()]
    } else {
        vec![format!("{note}.md"), note.to_string()]
    }
}

/// True for `.`, `..` and paths starting with `./` or `../`.
fn is_relative(path: &str) -> bool {
    path == "." || path == ".." || path.starts_with("./") || path.starts_with("../")
}

/// `path` relative to the folder of the note `source`, folded; `None` when it leaves the vault.
fn join(source: &str, path: &str) -> Option<String> {
    let dir = source.rsplit_once('/').map_or("", |(d, _)| d);
    normalize(&format!("{dir}/{path}"))
}

/// Folds `.` and `..`; `None` when the path leaves the vault.
pub fn normalize(path: &str) -> Option<String> {
    let unified = path.replace('\\', "/");
    let mut parts: Vec<&str> = Vec::new();
    for part in unified.split('/') {
        match part {
            "" | "." => {}
            ".." => {
                parts.pop()?;
            }
            p => parts.push(p),
        }
    }
    Some(parts.join("/"))
}

/// Refuses absolute paths and `..`: a path argument names a place inside the vault.
pub(crate) fn refuse_outside(name: &str) -> Result<(), String> {
    let path = Path::new(name);
    let escapes = path.is_absolute()
        || name.starts_with(['/', '\\'])
        || name.contains(':') && name.as_bytes().get(1) == Some(&b':')
        || path.components().any(|c| matches!(c, Component::ParentDir))
        || name.split(['/', '\\']).any(|part| part == "..");
    if escapes {
        Err(format!("{name}: the path is outside the vault"))
    } else {
        Ok(())
    }
}

/// Folder steps from the folder of `source` to the folder of `file`: up to their common
/// folder, then down. 0 for a sibling.
fn distance(source: &str, file: &str) -> usize {
    let folders = |p: &str| -> Vec<String> {
        fold(p).rsplit_once('/').map_or(Vec::new(), |(d, _)| {
            d.split('/').map(str::to_string).collect()
        })
    };
    let (from, to) = (folders(source), folders(file));
    let common = from.iter().zip(&to).take_while(|(a, b)| a == b).count();
    from.len() + to.len() - 2 * common
}

#[cfg(test)]
mod tests {
    use super::*;

    const FILES: &[&str] = &[
        "Note.md",
        "Index.md",
        "folder/Deep.md",
        "folder/Twin.md",
        "other/Twin.md",
        "assets/image.svg",
        "assets/doc.pdf",
    ];

    fn r(t: &str) -> Option<String> {
        resolve_link(t, FILES)
    }

    #[test]
    fn splits_note_heading_and_block() {
        let t = parse_target("Note#Second heading");
        assert_eq!(t.note, "Note");
        assert_eq!(t.heading.as_deref(), Some("Second heading"));
        let t = parse_target("/a\\b#^id");
        assert_eq!((t.note.as_str(), t.block.as_deref()), ("a/b", Some("id")));
        assert_eq!(parse_target("#Top").note, "");
    }

    #[test]
    fn exact_path_then_unique_basename() {
        assert_eq!(r("Note").as_deref(), Some("Note.md"));
        assert_eq!(r("folder/Deep").as_deref(), Some("folder/Deep.md"));
        assert_eq!(r("Deep").as_deref(), Some("folder/Deep.md"));
        assert_eq!(r("Deep.md").as_deref(), Some("folder/Deep.md"));
        assert_eq!(r("image.svg").as_deref(), Some("assets/image.svg"));
    }

    #[test]
    fn is_case_insensitive() {
        assert_eq!(r("note").as_deref(), Some("Note.md"));
        assert_eq!(r("note.MD").as_deref(), Some("Note.md"));
        assert_eq!(r("FOLDER/deep").as_deref(), Some("folder/Deep.md"));
    }

    #[test]
    fn exact_path_beats_a_basename_match() {
        let files = ["Twin.md", "a/Twin.md"];
        assert_eq!(resolve_link("Twin", &files).as_deref(), Some("Twin.md"));
        assert_eq!(resolve_link("a/Twin", &files).as_deref(), Some("a/Twin.md"));
    }

    #[test]
    fn missing_and_ambiguous_do_not_resolve() {
        assert_eq!(r("Missing"), None);
        assert_eq!(r("Twin"), None);
        assert_eq!(r("#Heading"), None);
        assert_eq!(r("other/Twin").as_deref(), Some("other/Twin.md"));
    }

    /// The files of `fixtures/vault/`.
    fn fixture() -> Resolver {
        let root = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../fixtures/vault");
        Resolver::new(&super::super::list_vault_files(&root))
    }

    #[test]
    fn a_wikilink_with_dot_segments_resolves_from_the_source_folder() {
        let r = fixture();
        let from = |t: &str| r.resolve_from("folder/Relative.md", t);
        assert_eq!(from("./Twin").as_deref(), Some("folder/Twin.md"));
        assert_eq!(from("../Note").as_deref(), Some("Note.md"));
        assert_eq!(from("../other/Twin#Twin").as_deref(), Some("other/Twin.md"));
        assert_eq!(from("./deep.MD").as_deref(), Some("folder/Deep.md"));
        // Without a source the same targets name nothing.
        assert_eq!(r.resolve("../Note"), None);
        // Only the source folder counts: no fallback to a name elsewhere.
        assert_eq!(from("./Index"), None);
        assert_eq!(from("../../Note"), None, "leaves the vault");
    }

    #[test]
    fn a_wikilink_without_dot_segments_starts_at_the_root() {
        let r = fixture();
        assert_eq!(
            r.resolve_from("folder/Relative.md", "Note").as_deref(),
            Some("Note.md")
        );
        assert_eq!(
            r.resolve_from("folder/Relative.md", "folder/Note")
                .as_deref(),
            Some("folder/Note.md")
        );
    }

    #[test]
    fn an_ambiguous_name_resolves_to_the_nearest_file() {
        let r = fixture();
        assert_eq!(
            r.resolve_from("folder/Relative.md", "Twin").as_deref(),
            Some("folder/Twin.md")
        );
        assert_eq!(
            r.resolve_from("other/Twin.md", "twin").as_deref(),
            Some("other/Twin.md")
        );
        // From the root both are one folder away: no nearest, no target.
        assert_eq!(r.resolve_from("Index.md", "Twin"), None);
        assert_eq!(r.resolve("Twin"), None);
        let deep = Resolver::new(&["a/b/X.md", "a/c/d/X.md", "e/X.md"]);
        assert_eq!(
            deep.resolve_from("a/b/c/S.md", "X").as_deref(),
            Some("a/b/X.md")
        );
        assert_eq!(
            deep.resolve_from("a/c/S.md", "X").as_deref(),
            Some("a/c/d/X.md")
        );
        assert_eq!(deep.resolve_from("S.md", "X").as_deref(), Some("e/X.md"));
    }

    #[test]
    fn a_markdown_link_prefers_the_sibling_over_the_root() {
        let r = fixture();
        let md = |p: &str| r.resolve_markdown_from("folder/Relative.md", p);
        assert_eq!(md("Note.md").as_deref(), Some("folder/Note.md"));
        assert_eq!(md("/Note.md").as_deref(), Some("Note.md"));
        assert_eq!(md("../Note.md").as_deref(), Some("Note.md"));
        assert_eq!(md("./Deep.md").as_deref(), Some("folder/Deep.md"));
        // From the root the same path names the root note.
        assert_eq!(
            r.resolve_markdown_from("Index.md", "Note.md").as_deref(),
            Some("Note.md")
        );
        // Not in the folder: found by name anywhere, the nearest of several.
        assert_eq!(md("Index.md").as_deref(), Some("Index.md"));
        assert_eq!(
            r.resolve_markdown_from("other/X.md", "Twin.md").as_deref(),
            Some("other/Twin.md")
        );
        assert_eq!(md("./Index.md"), None);
        assert_eq!(md("../../Note.md"), None);
    }

    #[test]
    fn nfc_and_nfd_name_the_same_file() {
        const NFC: &str = "\u{dc}bersicht";
        const NFD: &str = "U\u{308}bersicht";
        for (stored, typed) in [(NFD, NFC), (NFC, NFD)] {
            for folder in ["", "a/"] {
                let file = format!("{folder}{stored}.md");
                let files = [file.as_str()];
                for target in [typed.to_string(), typed.to_lowercase()] {
                    assert_eq!(resolve_link(&target, &files), Some(file.clone()));
                    let r = Resolver::new(&files);
                    assert_eq!(r.resolve_from("S.md", &target), Some(file.clone()));
                }
            }
        }
        // A folder stored in NFD: the source folder and the typed path still match.
        let r = Resolver::new(&["U\u{308}/Note.md", "b/Note.md"]);
        let nearest = r.resolve_from("\u{dc}/S.md", "Note");
        assert_eq!(nearest.as_deref(), Some("U\u{308}/Note.md"));
        let relative = r.resolve_from("\u{dc}/S.md", "./Note");
        assert_eq!(relative.as_deref(), Some("U\u{308}/Note.md"));
    }

    #[test]
    fn of_two_normalization_forms_the_typed_bytes_win() {
        let files = ["\u{dc}.md", "U\u{308}.md"];
        assert_eq!(resolve_link("\u{dc}", &files).as_deref(), Some("\u{dc}.md"));
        assert_eq!(
            resolve_link("U\u{308}", &files).as_deref(),
            Some("U\u{308}.md")
        );
        // Neither form is byte-identical to the lowercase name.
        assert_eq!(resolve_link("\u{fc}", &files), None);
    }

    #[test]
    fn paths_leaving_the_vault_are_refused() {
        for bad in [
            "../x.md",
            "a/../../x",
            "/etc/passwd",
            "\\win",
            "C:\\x",
            "..",
        ] {
            assert!(refuse_outside(bad).is_err(), "{bad}");
        }
        for good in ["Note", "folder/Deep.md", "./Note.md", "a..b.md"] {
            assert!(refuse_outside(good).is_ok(), "{good}");
        }
    }

    #[test]
    fn normalize_folds_dot_segments() {
        assert_eq!(normalize("a/./b/../c.md").as_deref(), Some("a/c.md"));
        assert_eq!(normalize("a\\b.md").as_deref(), Some("a/b.md"));
        assert_eq!(normalize("../a.md"), None);
    }
}
