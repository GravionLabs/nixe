//! Keeps links working when notes or folders are renamed or moved (#70), like Obsidian's
//! `alwaysUpdateLinks`: `[[wikilinks]]`, `![[embeds]]`, Markdown links and images, link reference
//! definitions and HTML `img src` and `a href` that point to a moved file are rewritten in the
//! notes that contain them, in the form `newLinkFormat` asks for.
//!
//! `plan` is pure (file lists and note texts in, new texts out). `rename_with_links` reads every
//! affected note first, renames, then writes all rewritten notes in one burst, so the vault
//! watcher reports one debounced batch.
//!
//! Not rewritten: links in the frontmatter, links inside code spans, fenced code and `%%comments%%`.

use std::collections::{HashMap, HashSet};
use std::ops::Range;
use std::path::Path;

use serde::Serialize;

use super::meta::file_links::{
    file_link, html_destinations, link_destination, markdown_link, reference_destination,
};
use super::meta::percent_decode;
use super::resolve::{fold, is_markdown_path, normalize, Resolver};

mod format;
mod lines;
mod rename;
pub use format::{link_format, LinkFormat};
use lines::rewrite_whole;
pub(super) use lines::{rewrite_lines, Edit};
#[cfg(test)]
use rename::finish_rename;
use rename::plan_renaming;
pub use rename::rename_with_links;
pub(crate) use rename::{rename_relinking, Relinking};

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
    let (text, links) = rewrite_lines(text, |line, masked| link_edits(line, masked, from, to, ctx));
    // An HTML tag may span several lines.
    let (text, html) = rewrite_whole(&text, |masked| {
        html_destinations(masked)
            .into_iter()
            .filter_map(|(_, span)| destination_edit(&text, span, Form::Html, from, to, ctx))
            .collect()
    });
    (text, links + html)
}

fn link_edits(line: &str, masked: &str, from: &str, to: &str, ctx: &Context) -> Vec<Edit> {
    let bytes = masked.as_bytes();
    let mut edits = Vec::new();
    let mut open_brackets: Vec<usize> = Vec::new();
    let mut i = 0;
    if let Some(span) = reference_destination(masked) {
        let angle = line[..span.start].ends_with('<');
        let form = if angle { Form::Angle } else { Form::Bare };
        edits.extend(destination_edit(line, span, form, from, to, ctx));
    }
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
                let open = open_brackets.pop().unwrap_or_default();
                if let Some((span, well_formed, close)) = link_destination(masked, i + 2) {
                    let image = open > 0 && bytes[open - 1] == b'!';
                    // As in the index: only a title may follow the path, except in a note link.
                    if well_formed || (!image && markdown_link(&masked[span.clone()]).is_some()) {
                        let angle = line[..span.start].ends_with('<');
                        let form = if angle { Form::Angle } else { Form::Bare };
                        edits.extend(destination_edit(line, span, form, from, to, ctx));
                    }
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

/// How a destination is written; each form needs other characters escaped.
#[derive(Clone, Copy)]
enum Form {
    /// `(dest)` of a Markdown link and `[label]: dest`.
    Bare,
    /// `<dest>` in either of them.
    Angle,
    /// The value of an HTML `src` or `href`.
    Html,
}

fn destination_edit(
    text: &str,
    span: Range<usize>,
    form: Form,
    from: &str,
    to: &str,
    ctx: &Context,
) -> Option<Edit> {
    let dest = &text[span.clone()];
    let decoded = match form {
        Form::Html => dest.replace("&amp;", "&"),
        Form::Bare | Form::Angle => dest.to_string(),
    };
    // Only what the index lists: no URL, no folder, no `#heading` of the note itself.
    file_link(&decoded)?;
    let path_len = dest.find('#').unwrap_or(dest.len());
    let path = percent_decode(&decoded[..decoded.find('#').unwrap_or(decoded.len())]);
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
    let new_path = path_text(new, to, false, Kind::Markdown, ctx);
    // A path that already reads so stays as written, however it is escaped.
    (new_path != path).then(|| Edit {
        start: span.start,
        end: span.start + path_len,
        text: encode_destination(&new_path, form),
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

fn encode_destination(path: &str, form: Form) -> String {
    let mut out = String::with_capacity(path.len());
    for c in path.chars() {
        match (c, form) {
            ('%', _) => out.push_str("%25"),
            // Would start the fragment.
            ('#', _) => out.push_str("%23"),
            ('<', _) => out.push_str("%3C"),
            ('>', _) => out.push_str("%3E"),
            // Would open a code span.
            ('`', _) => out.push_str("%60"),
            (' ', Form::Bare | Form::Html) => out.push_str("%20"),
            ('(', Form::Bare | Form::Html) => out.push_str("%28"),
            (')', Form::Bare | Form::Html) => out.push_str("%29"),
            ('"', Form::Html) => out.push_str("%22"),
            ('\'', Form::Html) => out.push_str("%27"),
            ('&', Form::Html) => out.push_str("&amp;"),
            (c, _) => out.push(c),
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

#[cfg(test)]
mod form_tests;
#[cfg(test)]
mod moved_tests;
#[cfg(test)]
mod tests;
