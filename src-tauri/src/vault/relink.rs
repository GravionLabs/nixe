//! Keeps links working when notes or folders are renamed or moved (#70), like Obsidian's
//! `alwaysUpdateLinks`: `[[wikilinks]]`, `![[embeds]]` and Markdown links that point to a moved
//! file are rewritten in the notes that contain them, in the form `newLinkFormat` asks for.
//!
//! `plan` is pure (file lists and note texts in, new texts out). `rename_with_links` reads every
//! affected note first, renames, then writes all rewritten notes in one burst, so the vault
//! watcher reports one debounced batch.
//!
//! Not rewritten: links in the frontmatter, links inside code spans, fenced code and `%%comments%%`.

use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::Path;

use serde::Serialize;

use super::meta::{has_scheme, percent_decode};
use super::resolve::{fold, is_markdown_path, normalize, Resolver};
use crate::write::{self, Again, Rewritten};

mod format;
mod lines;
pub use format::{link_format, LinkFormat};
pub(super) use lines::{rewrite_lines, Edit};

/// A file that changes its path; both vault-relative with forward slashes.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Move {
    pub from: String,
    pub to: String,
}

/// A note with rewritten links.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Rewrite {
    /// Path before the move.
    pub from: String,
    /// Path after the move (equal to `from` for a note that stays).
    pub to: String,
    /// The text `content` was computed from.
    pub read: String,
    pub content: String,
    /// Number of links changed.
    pub links: usize,
}

/// A note whose links change, as shown in the confirmation of a folder rename.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Change {
    /// Vault-relative path after the rename.
    pub path: String,
    pub links: usize,
}

/// The notes of `candidates` and of the moved files that hold links to be rewritten.
/// `files` is the vault before the move; `read` returns the text of a note by its old path.
pub fn plan(
    files: &[String],
    moves: &[Move],
    format: LinkFormat,
    candidates: &[String],
    read: impl Fn(&str) -> Option<String>,
) -> Vec<Rewrite> {
    if moves.is_empty() {
        return Vec::new();
    }
    let moved: HashMap<&str, &str> = moves
        .iter()
        .map(|m| (m.from.as_str(), m.to.as_str()))
        .collect();
    // Two files may end up on one path (a merge); the vault then holds that path once.
    let mut seen = HashSet::new();
    let new_files: Vec<String> = files
        .iter()
        .map(|f| moved.get(f.as_str()).map_or(f.as_str(), |t| *t).to_string())
        .filter(|f| seen.insert(f.clone()))
        .collect();
    let ctx = Context {
        moved: &moved,
        format,
        old_files: files.iter().map(String::as_str).collect(),
        old_lower: files.iter().map(|f| (fold(f), f.as_str())).collect(),
        old: Resolver::new(files),
        new: Resolver::new(&new_files),
    };
    let mut sources: Vec<&str> = candidates
        .iter()
        .map(String::as_str)
        .chain(moves.iter().map(|m| m.from.as_str()))
        .filter(|p| is_markdown_path(p) && ctx.old_files.contains(p))
        .collect();
    sources.sort_unstable();
    sources.dedup();
    sources
        .into_iter()
        .filter_map(|from| {
            let text = read(from)?;
            let to = moved.get(from).copied().unwrap_or(from);
            let (content, links) = rewrite_note(&text, from, to, &ctx);
            (links > 0).then(|| Rewrite {
                from: from.to_string(),
                to: to.to_string(),
                read: text,
                content,
                links,
            })
        })
        .collect()
}

struct Context<'a> {
    moved: &'a HashMap<&'a str, &'a str>,
    format: LinkFormat,
    old_files: HashSet<&'a str>,
    old_lower: HashMap<String, &'a str>,
    old: Resolver,
    new: Resolver,
}

fn rewrite_note(text: &str, from: &str, to: &str, ctx: &Context) -> (String, usize) {
    rewrite_lines(text, |line, masked| link_edits(line, masked, from, to, ctx))
}

fn link_edits(line: &str, masked: &str, from: &str, to: &str, ctx: &Context) -> Vec<Edit> {
    let bytes = masked.as_bytes();
    let mut edits = Vec::new();
    let mut open_brackets: Vec<usize> = Vec::new();
    let mut i = 0;
    while i < bytes.len() {
        match bytes[i] {
            b'[' if bytes.get(i + 1) == Some(&b'[') => {
                if let Some(end) = masked[i + 2..].find("]]").map(|e| e + i + 2) {
                    let inner = &masked[i + 2..end];
                    if !inner.trim().is_empty()
                        && !inner.contains('[')
                        && !inner.trim().eq_ignore_ascii_case("_toc_")
                    {
                        edits.extend(wikilink_edit(line, i + 2, end, from, to, ctx));
                        i = end + 2;
                        continue;
                    }
                }
                open_brackets.push(i);
            }
            b'[' => open_brackets.push(i),
            b']' if bytes.get(i + 1) == Some(&b'(') && !open_brackets.is_empty() => {
                open_brackets.pop();
                if let Some((start, end, close)) = destination(masked, i + 2) {
                    edits.extend(markdown_edit(line, start, end, from, to, ctx));
                    i = close;
                    continue;
                }
            }
            b']' => {
                open_brackets.pop();
            }
            _ => {}
        }
        i += 1;
    }
    edits
}

/// The destination of `(…)` after `](`: its `start..end` and the offset after the `)`.
fn destination(line: &str, from: usize) -> Option<(usize, usize, usize)> {
    let rest = &line[from..];
    let close = rest.find(')')?;
    let lead = rest[..close].len() - rest[..close].trim_start().len();
    let inside = &rest[lead..close];
    let (start, len) = if let Some(angle) = inside.strip_prefix('<') {
        (from + lead + 1, angle.find('>')?)
    } else {
        (
            from + lead,
            inside.split_whitespace().next().map_or(0, str::len),
        )
    };
    Some((start, start + len, from + close + 1))
}

fn wikilink_edit(
    line: &str,
    inner_start: usize,
    inner_end: usize,
    from: &str,
    to: &str,
    ctx: &Context,
) -> Option<Edit> {
    let inner = &line[inner_start..inner_end];
    let target_end = inner.find(['#', '|']).unwrap_or(inner.len());
    let raw = inner[..target_end].trim_end_matches('\\'); // the `\` of `\|` in a table stays
    let target = raw.trim();
    if target.is_empty() {
        return None;
    }
    let old = ctx.old.resolve_from(from, target)?;
    let source_moved = from != to;
    let new = match ctx.moved.get(old.as_str()).copied() {
        Some(new) => new,
        None if source_moved => old.as_str(),
        None => return None,
    };
    // A link of a moved note that still finds its file from the new place stays as written.
    if source_moved && ctx.new.resolve_from(to, target).as_deref() == Some(new) {
        return None;
    }
    let start = inner_start + (raw.len() - raw.trim_start().len());
    // A note is written without `.md` unless the link had an extension.
    let strip = new.to_lowercase().ends_with(".md") && !is_markdown_path(target);
    let text = path_text(new, to, strip, Kind::Wikilink, ctx);
    (text != target).then_some(Edit {
        start,
        end: start + target.len(),
        text,
    })
}

fn markdown_edit(
    line: &str,
    start: usize,
    end: usize,
    from: &str,
    to: &str,
    ctx: &Context,
) -> Option<Edit> {
    let dest = &line[start..end];
    if dest.is_empty() || dest.starts_with('#') || has_scheme(dest) {
        return None;
    }
    let path_len = dest.find('#').unwrap_or(dest.len());
    let path = percent_decode(&dest[..path_len]);
    let (old, relative) = match relative_target(&path, from, ctx) {
        Some(found) => (found, true),
        None => (ctx.old.resolve_from(from, &path)?, false),
    };
    let target_moved = ctx.moved.get(old.as_str()).copied();
    // A moved note keeps its relative links working by recomputing them.
    let source_moved = from != to && relative && !path.starts_with('/');
    let new = match target_moved {
        Some(new) => new,
        None if source_moved => old.as_str(),
        None => return None,
    };
    let text = path_text(new, to, false, Kind::Markdown, ctx);
    let angle = line[..start].ends_with('<');
    let text = if angle {
        text
    } else {
        encode_destination(&text)
    };
    (text != dest[..path_len]).then_some(Edit {
        start,
        end: start + path_len,
        text,
    })
}

/// The file a Markdown link path names relative to the note `from` (or the vault root for a
/// leading `/`), found by exact path first, then ignoring case (and NFC/NFD).
fn relative_target(path: &str, from: &str, ctx: &Context) -> Option<String> {
    let joined = match path.strip_prefix('/') {
        Some(rooted) => normalize(rooted)?,
        None => {
            let dir = from.rsplit_once('/').map_or("", |(d, _)| d);
            normalize(&format!("{dir}/{path}"))?
        }
    };
    if ctx.old_files.contains(joined.as_str()) {
        return Some(joined);
    }
    ctx.old_lower.get(&fold(&joined)).map(|f| f.to_string())
}

/// The kind of link a path is written into; each resolves by its own rules from the source.
#[derive(Clone, Copy, PartialEq, Eq)]
enum Kind {
    Wikilink,
    Markdown,
}

/// How `target` (vault-relative, after the move) is written in the note `source` (after the move):
/// the form of `newLinkFormat` when it resolves from `source` to `target` (the index reads it
/// from there), else a form that does: `./` before a relative path, a root-anchored `/path` for a
/// Markdown link, the full path for a wikilink.
fn path_text(target: &str, source: &str, strip_md: bool, kind: Kind, ctx: &Context) -> String {
    let unextended = |p: &str| {
        if strip_md {
            p[..p.len() - ".md".len()].to_string()
        } else {
            p.to_string()
        }
    };
    let names_target = |text: &str| {
        let found = match kind {
            Kind::Wikilink => ctx.new.resolve_from(source, text),
            Kind::Markdown => ctx.new.resolve_markdown_from(source, text),
        };
        found.as_deref() == Some(target)
    };
    let absolute = unextended(target);
    let relative = unextended(&relative_path(source, target));
    let mut candidates: Vec<String> = match ctx.format {
        LinkFormat::Absolute => vec![absolute.clone()],
        LinkFormat::Relative => {
            let mut forms = vec![relative.clone()];
            if !relative.starts_with("../") {
                forms.push(format!("./{relative}"));
            }
            forms
        }
        LinkFormat::Shortest => {
            let parts: Vec<&str> = target.split('/').collect();
            (1..=parts.len())
                .map(|k| unextended(&parts[parts.len() - k..].join("/")))
                .collect()
        }
    };
    if kind == Kind::Markdown {
        candidates.push(format!("/{absolute}"));
    }
    candidates
        .into_iter()
        .find(|c| names_target(c))
        .unwrap_or(absolute)
}

/// `target` as seen from the folder of `source`; both vault-relative.
fn relative_path(source: &str, target: &str) -> String {
    let dir: Vec<&str> = source
        .rsplit_once('/')
        .map_or(Vec::new(), |(d, _)| d.split('/').collect());
    let to: Vec<&str> = target.split('/').collect();
    let common = dir
        .iter()
        .zip(&to[..to.len() - 1])
        .take_while(|(a, b)| a == b)
        .count();
    let mut out: Vec<&str> = vec![".."; dir.len() - common];
    out.extend(&to[common..]);
    out.join("/")
}

fn encode_destination(path: &str) -> String {
    let mut out = String::with_capacity(path.len());
    for c in path.chars() {
        match c {
            ' ' => out.push_str("%20"),
            '%' => out.push_str("%25"),
            '(' => out.push_str("%28"),
            ')' => out.push_str("%29"),
            '<' => out.push_str("%3C"),
            '>' => out.push_str("%3E"),
            c => out.push(c),
        }
    }
    out
}

/// How a link names `target` when written in `source`, in the vault `files` (as it is after the
/// change). `strip_md` writes a note without its extension.
pub(super) fn link_text(
    files: &[String],
    format: LinkFormat,
    target: &str,
    source: &str,
    strip_md: bool,
) -> String {
    let moved = HashMap::new();
    let ctx = Context {
        moved: &moved,
        format,
        old_files: HashSet::new(),
        old_lower: HashMap::new(),
        old: Resolver::new(&[] as &[String]),
        new: Resolver::new(files),
    };
    path_text(target, source, strip_md, Kind::Wikilink, &ctx)
}

/// `text`, written in `from`, as it reads in `to`: Markdown links with a path relative to the
/// note are recomputed, and so are wikilinks that would name another file or none from there.
/// `files` is the vault, `files_after` the vault with `to` in it.
pub(super) fn relocate_links(
    text: &str,
    from: &str,
    to: &str,
    files: &[String],
    files_after: &[String],
    format: LinkFormat,
) -> String {
    let moved = HashMap::new();
    let ctx = Context {
        moved: &moved,
        format,
        old_files: files.iter().map(String::as_str).collect(),
        old_lower: files.iter().map(|f| (fold(f), f.as_str())).collect(),
        old: Resolver::new(files),
        new: Resolver::new(files_after),
    };
    rewrite_note(text, from, to, &ctx).0
}

// ---------------------------------------------------------------------------------------------
// Renaming
// ---------------------------------------------------------------------------------------------

/// The vault-relative form of `path`, forward slashes; `None` when it is not below `root`.
pub(super) fn relative_to(root: &Path, path: &Path) -> Option<String> {
    let canonical = dunce::canonicalize(root).ok();
    let rel = path
        .strip_prefix(root)
        .ok()
        .or_else(|| canonical.as_deref().and_then(|c| path.strip_prefix(c).ok()))?;
    Some(rel.to_string_lossy().replace('\\', "/"))
}

/// The files that move when `from` becomes `to`: the file itself or every file below the folder.
fn moves_of(files: &[String], from: &str, to: &str) -> Vec<Move> {
    let folder = format!("{from}/");
    files
        .iter()
        .filter_map(|f| {
            if f == from {
                Some(Move {
                    from: f.clone(),
                    to: to.to_string(),
                })
            } else {
                f.strip_prefix(&folder).map(|rest| Move {
                    from: f.clone(),
                    to: format!("{to}/{rest}"),
                })
            }
        })
        .collect()
}

/// The links a move rewrites, with what is needed to compute a note again.
pub(crate) struct Relinking {
    pub files: Vec<String>,
    pub moves: Vec<Move>,
    pub format: LinkFormat,
    pub rewrites: Vec<Rewrite>,
}

impl Relinking {
    /// Reads the notes that the moves of `moves` change. `referrers` names the notes that link to
    /// the given files (the index); `None` means it cannot tell and every note is checked.
    pub(crate) fn plan(
        root: &Path,
        files: Vec<String>,
        moves: Vec<Move>,
        referrers: impl Fn(&[String]) -> Option<Vec<String>>,
    ) -> Self {
        let targets: Vec<String> = moves.iter().map(|m| m.from.clone()).collect();
        let candidates = if targets.is_empty() {
            Vec::new()
        } else {
            referrers(&targets).unwrap_or_else(|| files.clone())
        };
        let format = link_format(root);
        let rewrites = plan(&files, &moves, format, &candidates, |path| {
            String::from_utf8(fs::read(root.join(path)).ok()?).ok()
        });
        Self {
            files,
            moves,
            format,
            rewrites,
        }
    }

    /// Writes the rewritten notes, after the files have moved. A note that changed meanwhile is
    /// computed again, once. Returns the notes written and, for every other one, why not.
    pub(crate) fn write(self, root: &Path) -> (Vec<Change>, Vec<String>) {
        let mut changes = Vec::new();
        let mut failed = Vec::new();
        for r in self.rewrites {
            let mut links = r.links;
            let again = |now: &str| {
                let read = |p: &str| (p == r.from).then(|| now.to_string());
                let only = std::slice::from_ref(&r.from);
                match plan(&self.files, &self.moves, self.format, only, read).pop() {
                    Some(next) => {
                        links = next.links;
                        Again::Write(next.content)
                    }
                    None => Again::Keep,
                }
            };
            let abs = root.join(&r.to);
            match write::rewrite_text_file(root, &abs, Some(&r.read), &r.content, again) {
                Ok(Rewritten::Written) => changes.push(Change { path: r.to, links }),
                Ok(Rewritten::Kept) => {}
                Ok(Rewritten::Skipped) => failed.push(write::skipped(&r.to)),
                Err(e) => failed.push(e),
            }
        }
        (changes, failed)
    }
}

fn plan_renaming(
    root: &Path,
    from: &Path,
    to: &Path,
    referrers: impl Fn(&[String]) -> Option<Vec<String>>,
) -> Relinking {
    let (files, moves) = match (relative_to(root, from), relative_to(root, to)) {
        (Some(from), Some(to)) => {
            let files = super::list_vault_files(root);
            let moves = moves_of(&files, &from, &to);
            (files, moves)
        }
        _ => (Vec::new(), Vec::new()),
    };
    Relinking::plan(root, files, moves, referrers)
}

/// The rewrites a rename of `from` to `to` would make; see [`Relinking::plan`] for `referrers`.
pub fn plan_rename(
    root: &Path,
    from: &Path,
    to: &Path,
    referrers: impl Fn(&[String]) -> Option<Vec<String>>,
) -> Vec<Rewrite> {
    plan_renaming(root, from, to, referrers).rewrites
}

/// What a rename of `from` to `to` would change, for the confirmation.
pub fn preview(
    root: &Path,
    from: &Path,
    to: &Path,
    referrers: impl Fn(&[String]) -> Option<Vec<String>>,
) -> Vec<Change> {
    plan_rename(root, from, to, referrers)
        .into_iter()
        .map(|r| Change {
            path: r.to,
            links: r.links,
        })
        .collect()
}

/// A rename that happened: the notes whose links were rewritten, and the message for those that
/// were not.
pub(crate) struct Renamed {
    pub changes: Vec<Change>,
    pub unlinked: Option<String>,
}

fn finish_rename(
    root: &Path,
    from: &Path,
    to: &Path,
    planned: Relinking,
) -> Result<Renamed, String> {
    crate::fileops::rename_path(root, from, to)?;
    let (changes, failed) = planned.write(root);
    let unlinked = (!failed.is_empty()).then(|| {
        format!(
            "renamed, but links could not be updated: {}",
            failed.join("; ")
        )
    });
    Ok(Renamed { changes, unlinked })
}

/// [`rename_with_links`] that tells a failed rename (`Err`) from links that stayed.
pub(crate) fn rename_relinking(
    root: &Path,
    from: &Path,
    to: &Path,
    referrers: impl Fn(&[String]) -> Option<Vec<String>>,
) -> Result<Renamed, String> {
    let planned = plan_renaming(root, from, to, referrers);
    finish_rename(root, from, to, planned)
}

/// Renames `from` to `to` and rewrites the links to it, in one go: the notes are read before
/// the rename and written right after it. Nothing is written when the rename fails.
pub fn rename_with_links(
    root: &Path,
    from: &Path,
    to: &Path,
    referrers: impl Fn(&[String]) -> Option<Vec<String>>,
) -> Result<Vec<Change>, String> {
    let done = rename_relinking(root, from, to, referrers)?;
    done.unlinked.map_or(Ok(done.changes), Err)
}

#[cfg(test)]
mod moved_tests;
#[cfg(test)]
mod tests;
