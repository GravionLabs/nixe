//! The note composer (#113), like Obsidian's: extract a selection or a section into a new or an
//! existing note, and merge a note into another one.
//!
//! The planning is pure (file list and note texts in, the new texts out), so the confirmation can
//! show every note that changes before anything is written. All texts are read while planning,
//! and the writes follow in one burst, so the vault watcher reports one debounced batch. A note
//! that changed in between is planned again, once, and skipped when the writes already done do
//! not fit the new plan.
//!
//! Links that follow the text:
//! - Extract: `[[Source#Heading]]` and `[[Source#^block]]` for a heading or block id that moved
//!   now name the target (also `[[#Heading]]` inside the source). In the moved text `[[#Other]]`
//!   names the source, Markdown links with a path relative to the note are recomputed and so are
//!   wikilinks that would name another file from the target. Relative wikilinks of other notes
//!   are followed like any other.
//! - Merge: every link to the merged note names the target (the rewrite of `relink`), with heading
//!   and block kept; the merged note goes to `.trash/`. Its frontmatter is not appended.
//!
//! Not rewritten: Markdown links with a `#heading` fragment, links in the frontmatter, in code and
//! in `%%comments%%`.

use std::cell::RefCell;
use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::Path;

use serde::{Deserialize, Serialize};

use super::meta::{self, closes_fence, opens_fence, split_frontmatter};
use super::relink::{
    link_format, link_text, plan, relative_to, relocate_links, rewrite_lines, Edit, LinkFormat,
    Move,
};
use super::resolve::{is_markdown_path, Resolver};
use crate::write::{self, Again, Rewritten};

/// What happens to a note.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Action {
    /// A new note receives the extracted text.
    Create,
    /// The text goes to the end of an existing note.
    Append,
    /// Text or links change.
    Update,
    /// The note moves to `.trash/`.
    Trash,
}

/// A note the operation changes, as shown in the confirmation.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Change {
    /// Vault-relative, forward slashes.
    pub path: String,
    pub action: Action,
    /// Number of links rewritten in the note.
    pub links: usize,
}

/// What to extract from the source note.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum What {
    /// A selection: UTF-16 offsets (those of the editor) and the text the editor selected, which
    /// guards against a note that changed meanwhile.
    Selection {
        start: usize,
        end: usize,
        expected: String,
    },
    /// The heading on this 1-based line with everything below it up to the next heading of the
    /// same or a higher level.
    Heading { line: usize },
}

/// The result of planning: the texts to write, in order (the first must succeed for the rest to
/// run), the note to trash and what the confirmation lists.
#[derive(Debug, Default)]
pub struct Plan {
    pub writes: Vec<(String, String)>,
    pub trash: Option<String>,
    pub changes: Vec<Change>,
    /// The texts the plan was computed from.
    pub reads: HashMap<String, String>,
}

impl Plan {
    fn content_of(&self, path: &str) -> Option<&str> {
        self.writes
            .iter()
            .find(|(p, _)| p == path)
            .map(|(_, c)| c.as_str())
    }
}

/// Reads a note by its vault-relative path.
type Read<'a> = dyn Fn(&str) -> Option<String> + 'a;

/// A plan made from the disk, and the way to make it again from other texts.
struct OnDisk {
    plan: Plan,
    again: Box<dyn Fn(&Read) -> Result<Plan, String>>,
}

impl OnDisk {
    fn new(
        root: &Path,
        again: impl Fn(&Read) -> Result<Plan, String> + 'static,
    ) -> Result<Self, String> {
        let reads = RefCell::new(HashMap::new());
        let mut plan = again(&|path| {
            let text = read_note(root, path)?;
            reads.borrow_mut().insert(path.to_string(), text.clone());
            Some(text)
        })?;
        plan.reads = reads.into_inner();
        Ok(Self {
            plan,
            again: Box::new(again),
        })
    }

    /// The plan when `path` holds `now` and every other note what was read.
    fn replan(
        &self,
        reads: &HashMap<String, String>,
        path: &str,
        now: &str,
    ) -> Result<Plan, String> {
        (self.again)(&|p| {
            if p == path {
                Some(now.to_string())
            } else {
                reads.get(p).cloned()
            }
        })
    }
}

// ---------------------------------------------------------------------------------------------
// Ranges
// ---------------------------------------------------------------------------------------------

/// Byte range of the UTF-16 range `start..end` of `text`; `None` when it is empty, outside the
/// text or splits a character.
fn utf16_range(text: &str, start: usize, end: usize) -> Option<(usize, usize)> {
    if start >= end {
        return None;
    }
    let (mut from, mut to) = (None, None);
    let mut units = 0;
    for (i, c) in text.char_indices() {
        if units == start {
            from = Some(i);
        }
        if units == end {
            to = Some(i);
            break;
        }
        units += c.len_utf16();
        if units > start && from.is_none() {
            return None;
        }
        if units > end && to.is_none() {
            return None;
        }
    }
    if units == start {
        from = Some(text.len());
    }
    if units == end && to.is_none() {
        to = Some(text.len());
    }
    Some((from?, to?))
}

/// Byte range of the section of the heading on `line` (1-based).
fn section_range(text: &str, line: usize) -> Option<(usize, usize)> {
    let plain = text.strip_prefix('\u{feff}').unwrap_or(text);
    let bom = text.len() - plain.len();
    let body_start = bom + split_frontmatter(plain).map_or(0, |(_, body)| plain.len() - body.len());
    // (1-based line, byte offset, level)
    let mut headings: Vec<(usize, usize, u8)> = Vec::new();
    let mut fence = None;
    let mut offset = 0;
    for (n, raw) in text.split_inclusive('\n').enumerate() {
        let start = offset;
        offset += raw.len();
        if start < body_start {
            continue;
        }
        let bare = raw.trim_end_matches(['\n', '\r']);
        if let Some(open) = &fence {
            if closes_fence(bare, open) {
                fence = None;
            }
            continue;
        }
        if let Some(open) = opens_fence(bare) {
            fence = Some(open);
            continue;
        }
        if let Some(h) = meta::heading(bare) {
            headings.push((n + 1, start, h.level));
        }
    }
    let at = headings.iter().position(|h| h.0 == line)?;
    let (_, start, level) = headings[at];
    let end = headings[at + 1..]
        .iter()
        .find(|h| h.2 <= level)
        .map_or(text.len(), |h| h.1);
    Some((start, end))
}

// ---------------------------------------------------------------------------------------------
// Link retargeting
// ---------------------------------------------------------------------------------------------

/// How a heading or block id is compared: headings by their words without case, blocks by id.
fn anchor_key(anchor: &str) -> String {
    match anchor.trim().strip_prefix('^') {
        Some(id) => format!("^{}", id.trim()),
        None => anchor
            .split_whitespace()
            .collect::<Vec<_>>()
            .join(" ")
            .to_lowercase(),
    }
}

/// The headings and block ids of `text`, as `anchor_key`s.
fn anchors_of(text: &str) -> HashSet<String> {
    let meta = meta::extract(text);
    meta.headings
        .iter()
        .map(|h| anchor_key(&h.text))
        .chain(meta.blocks.iter().map(|b| format!("^{b}")))
        .collect()
}

/// The edits of the note part in the `[[Note#anchor]]` links of a line. `rule` gets the trimmed
/// note part (empty for `[[#anchor]]`) and the key of the anchor and returns the new note part.
fn anchor_edits(
    line: &str,
    masked: &str,
    rule: &dyn Fn(&str, &str) -> Option<String>,
) -> Vec<Edit> {
    let mut edits = Vec::new();
    let mut i = 0;
    while let Some(open) = masked[i..].find("[[").map(|p| p + i) {
        let Some(end) = masked[open + 2..].find("]]").map(|p| p + open + 2) else {
            break;
        };
        let inner = &masked[open + 2..end];
        if inner.contains('[') {
            i = open + 1;
            continue;
        }
        i = end + 2;
        let head = &line[open + 2..open + 2 + inner.find('|').unwrap_or(inner.len())];
        let Some(hash) = head.find('#') else { continue };
        let note = &head[..hash];
        let anchor = head[hash + 1..].split('#').next().unwrap_or("");
        if let Some(text) = rule(note.trim(), &anchor_key(anchor)) {
            if text != note {
                edits.push(Edit {
                    start: open + 2,
                    end: open + 2 + hash,
                    text,
                });
            }
        }
    }
    edits
}

/// What an extraction needs to know to retarget links.
struct Moved<'a> {
    files_after: &'a [String],
    format: LinkFormat,
    source: &'a str,
    target: &'a str,
    anchors: &'a HashSet<String>,
    old: Resolver,
    new: Resolver,
}

impl Moved<'_> {
    fn name_of(&self, note: &str, from: &str) -> String {
        link_text(self.files_after, self.format, note, from, true)
    }

    /// In a note that stays (the source without the extracted text, or any other note): links to
    /// an anchor that moved name the target.
    fn remaining(&self, text: &str, here: &str) -> (String, usize) {
        if self.anchors.is_empty() {
            return (text.to_string(), 0);
        }
        let name = self.name_of(self.target, here);
        rewrite_lines(text, |line, masked| {
            anchor_edits(line, masked, &|note, key| {
                if !self.anchors.contains(key) {
                    return None;
                }
                let names_source = if note.is_empty() {
                    here == self.source
                } else {
                    self.old.resolve_from(here, note).as_deref() == Some(self.source)
                };
                names_source.then(|| name.clone())
            })
        })
    }

    /// In the extracted text, now in the target: links to anchors that stayed name the source.
    fn moved(&self, text: &str) -> (String, usize) {
        let to_source = self.name_of(self.source, self.target);
        let to_target = self.name_of(self.target, self.target);
        rewrite_lines(text, |line, masked| {
            anchor_edits(line, masked, &|note, key| {
                if note.is_empty() {
                    return (!self.anchors.contains(key)).then(|| to_source.clone());
                }
                (self.anchors.contains(key)
                    && self.new.resolve_from(self.target, note).as_deref() == Some(self.source))
                .then(|| to_target.clone())
            })
        })
    }
}

// ---------------------------------------------------------------------------------------------
// Extract
// ---------------------------------------------------------------------------------------------

fn line_ending(text: &str) -> &str {
    if text.ends_with("\r\n") {
        "\r\n"
    } else if text.ends_with('\n') {
        "\n"
    } else {
        ""
    }
}

fn check_target(source: &str, target: &str, files: &[String]) -> Result<(), String> {
    if !target.to_lowercase().ends_with(".md") {
        return Err(format!("not a note: {target}"));
    }
    if target == source {
        return Err("the target is the note itself".into());
    }
    if target
        .split('/')
        .any(|p| p.is_empty() || p == "." || p == "..")
        || target.starts_with(".trash/")
        || target.starts_with(".obsidian/")
        || target.starts_with(".git/")
    {
        return Err(format!("not a path of the vault: {target}"));
    }
    if files
        .iter()
        .any(|f| f != target && f.eq_ignore_ascii_case(target))
    {
        return Err(format!(
            "a note with another capitalization exists: {target}"
        ));
    }
    Ok(())
}

/// Plans the extraction of `what` from `source` into `target` (new when `target_text` is
/// `None`). `files` is the vault, `read` returns the text of a note, `candidates` the notes
/// that may link to the source.
#[expect(
    clippy::too_many_arguments,
    reason = "the inputs of one extraction, the note reader among them"
)]
pub fn plan_extract(
    files: &[String],
    format: LinkFormat,
    source: &str,
    what: &What,
    target: &str,
    embed: bool,
    candidates: &[String],
    read: impl Fn(&str) -> Option<String>,
) -> Result<Plan, String> {
    check_target(source, target, files)?;
    let raw = read(source).ok_or_else(|| format!("cannot read {source}"))?;
    // The editor counts offsets in text with `\n` line ends and without a BOM; so do we, and
    // the source gets its own line ends and BOM back when it is written.
    let bom = raw.starts_with('\u{feff}');
    let crlf = raw.contains("\r\n");
    let source_text = raw.trim_start_matches('\u{feff}').replace("\r\n", "\n");
    let target_text = if files.iter().any(|f| f == target) {
        Some(read(target).ok_or_else(|| format!("cannot read {target}"))?)
    } else {
        None
    };
    let (start, end) = match what {
        What::Selection {
            start,
            end,
            expected,
        } => {
            let range = utf16_range(&source_text, *start, *end)
                .ok_or_else(|| "the selection is empty or outside the note".to_string())?;
            if source_text[range.0..range.1] != *expected {
                return Err("the note changed since the selection was made".into());
            }
            range
        }
        What::Heading { line } => section_range(&source_text, *line)
            .ok_or_else(|| format!("no heading on line {line}"))?,
    };
    let moved_raw = &source_text[start..end];
    if moved_raw.trim().is_empty() {
        return Err("nothing to extract".into());
    }
    let mut files_after = files.to_vec();
    if target_text.is_none() {
        files_after.push(target.to_string());
    }
    let anchors = anchors_of(moved_raw);
    let ctx = Moved {
        files_after: &files_after,
        format,
        source,
        target,
        anchors: &anchors,
        old: Resolver::new(files),
        new: Resolver::new(&files_after),
    };

    // The source: a link or an embed where the text was.
    let name = ctx.name_of(target, source);
    let marker = if embed { "!" } else { "" };
    let left = format!(
        "{}{marker}[[{name}]]{}",
        &source_text[..start],
        line_ending(moved_raw)
    );
    let (source_new, source_links) =
        ctx.remaining(&format!("{left}{}", &source_text[end..]), source);

    // The moved text, as it reads in the target.
    let relocated = relocate_links(moved_raw, source, target, files, &files_after, format);
    let (moved_text, moved_links) = ctx.moved(&relocated);
    let moved_text = moved_text.trim_start_matches(['\n', '\r']).trim_end();

    let mut plan = Plan::default();
    let mut target_links = moved_links;
    let target_content = match target_text {
        None => format!("{moved_text}\n"),
        Some(existing) => {
            let (existing, links) = ctx.remaining(&existing, target);
            target_links += links;
            let head = existing.trim_end();
            if head.is_empty() {
                format!("{moved_text}\n")
            } else {
                format!("{head}\n\n{moved_text}\n")
            }
        }
    };
    let new_target = files.iter().all(|f| f != target);
    plan.changes.push(Change {
        path: target.to_string(),
        action: if new_target {
            Action::Create
        } else {
            Action::Append
        },
        links: target_links,
    });
    plan.writes.push((target.to_string(), target_content));
    plan.changes.push(Change {
        path: source.to_string(),
        action: Action::Update,
        links: source_links,
    });
    let source_new = if crlf {
        source_new.replace('\n', "\r\n")
    } else {
        source_new
    };
    let source_new = if bom {
        format!("\u{feff}{source_new}")
    } else {
        source_new
    };
    plan.writes.push((source.to_string(), source_new));

    let mut others: Vec<&String> = candidates
        .iter()
        .filter(|p| is_markdown_path(p) && *p != source && *p != target && files.contains(p))
        .collect();
    others.sort_unstable();
    others.dedup();
    for path in others {
        let Some(text) = read(path) else { continue };
        let (content, links) = ctx.remaining(&text, path);
        if links > 0 {
            plan.changes.push(Change {
                path: path.clone(),
                action: Action::Update,
                links,
            });
            plan.writes.push((path.clone(), content));
        }
    }
    Ok(plan)
}

// ---------------------------------------------------------------------------------------------
// Merge
// ---------------------------------------------------------------------------------------------

/// Plans appending `source` to `target` (both existing notes), the rewrite of the links to
/// `source` and its move to `.trash/`.
pub fn plan_merge(
    files: &[String],
    format: LinkFormat,
    source: &str,
    target: &str,
    candidates: &[String],
    read: impl Fn(&str) -> Option<String>,
) -> Result<Plan, String> {
    if source == target {
        return Err("the target is the note itself".into());
    }
    for path in [source, target] {
        if !is_markdown_path(path) || !files.iter().any(|f| f == path) {
            return Err(format!("not a note of the vault: {path}"));
        }
    }
    let mut candidates = candidates.to_vec();
    candidates.push(target.to_string());
    let moves = [Move {
        from: source.to_string(),
        to: target.to_string(),
    }];
    let rewrites = plan(files, &moves, format, &candidates, &read);
    let text_of = |path: &str| -> Result<(String, usize), String> {
        match rewrites.iter().find(|r| r.from == path) {
            Some(r) => Ok((r.content.clone(), r.links)),
            None => read(path)
                .map(|t| (t, 0))
                .ok_or_else(|| format!("cannot read {path}")),
        }
    };
    let (source_text, source_links) = text_of(source)?;
    let (target_text, target_links) = text_of(target)?;
    let source_text = source_text.strip_prefix('\u{feff}').unwrap_or(&source_text);
    let body = split_frontmatter(source_text).map_or(source_text, |(_, body)| body);
    let body = body.trim_matches(['\n', '\r']);
    let head = target_text.trim_end();
    let merged = match (head.is_empty(), body.is_empty()) {
        (_, true) => target_text.clone(),
        (true, false) => format!("{body}\n"),
        (false, false) => format!("{head}\n\n{body}\n"),
    };

    let mut result = Plan::default();
    result.changes.push(Change {
        path: target.to_string(),
        action: Action::Append,
        links: target_links + source_links,
    });
    result.writes.push((target.to_string(), merged));
    for r in &rewrites {
        if r.from == source || r.from == target {
            continue;
        }
        result.changes.push(Change {
            path: r.to.clone(),
            action: Action::Update,
            links: r.links,
        });
        result.writes.push((r.to.clone(), r.content.clone()));
    }
    result.changes.push(Change {
        path: source.to_string(),
        action: Action::Trash,
        links: 0,
    });
    result.trash = Some(source.to_string());
    Ok(result)
}

// ---------------------------------------------------------------------------------------------
// On disk
// ---------------------------------------------------------------------------------------------

fn read_note(root: &Path, path: &str) -> Option<String> {
    String::from_utf8(fs::read(root.join(path)).ok()?).ok()
}

fn rel(root: &Path, path: &str) -> Result<String, String> {
    relative_to(root, Path::new(path)).ok_or_else(|| format!("not a path of the vault: {path}"))
}

fn candidates(
    files: &[String],
    source: &str,
    referrers: impl Fn(&[String]) -> Option<Vec<String>>,
) -> Vec<String> {
    referrers(&[source.to_string()]).unwrap_or_else(|| files.to_vec())
}

/// What `extract` would change; writes nothing.
pub fn preview_extract(
    root: &Path,
    source: &str,
    what: &What,
    target: &str,
    embed: bool,
    referrers: impl Fn(&[String]) -> Option<Vec<String>>,
) -> Result<Vec<Change>, String> {
    Ok(
        plan_extract_on_disk(root, source, what, target, embed, referrers)?
            .plan
            .changes,
    )
}

fn plan_extract_on_disk(
    root: &Path,
    source: &str,
    what: &What,
    target: &str,
    embed: bool,
    referrers: impl Fn(&[String]) -> Option<Vec<String>>,
) -> Result<OnDisk, String> {
    let (source, target) = (rel(root, source)?, rel(root, target)?);
    let files = super::list_vault_files(root);
    let found = candidates(&files, &source, referrers);
    let format = link_format(root);
    let what = what.clone();
    OnDisk::new(root, move |read| {
        let mut files = files.clone();
        // A new target that somebody else has created meanwhile is appended to.
        if !files.contains(&target) && read(&target).is_some() {
            files.push(target.clone());
        }
        plan_extract(&files, format, &source, &what, &target, embed, &found, read)
    })
}

/// Moves the text into the target note and leaves a link or an embed. Returns the notes changed.
pub fn extract(
    root: &Path,
    source: &str,
    what: &What,
    target: &str,
    embed: bool,
    referrers: impl Fn(&[String]) -> Option<Vec<String>>,
) -> Result<Vec<Change>, String> {
    let plan = plan_extract_on_disk(root, source, what, target, embed, referrers)?;
    apply(root, plan)
}

/// What `merge` would change; writes nothing.
pub fn preview_merge(
    root: &Path,
    source: &str,
    target: &str,
    referrers: impl Fn(&[String]) -> Option<Vec<String>>,
) -> Result<Vec<Change>, String> {
    Ok(plan_merge_on_disk(root, source, target, referrers)?
        .plan
        .changes)
}

fn plan_merge_on_disk(
    root: &Path,
    source: &str,
    target: &str,
    referrers: impl Fn(&[String]) -> Option<Vec<String>>,
) -> Result<OnDisk, String> {
    let (source, target) = (rel(root, source)?, rel(root, target)?);
    let files = super::list_vault_files(root);
    let found = candidates(&files, &source, referrers);
    let format = link_format(root);
    OnDisk::new(root, move |read| {
        plan_merge(&files, format, &source, &target, &found, read)
    })
}

/// Appends `source` to `target`, rewrites the links to it and moves it to `.trash/`.
pub fn merge(
    root: &Path,
    source: &str,
    target: &str,
    referrers: impl Fn(&[String]) -> Option<Vec<String>>,
) -> Result<Vec<Change>, String> {
    let plan = plan_merge_on_disk(root, source, target, referrers)?;
    apply(root, plan)
}

/// Writes one planned note. `done` holds the notes written before it: a new plan has to give
/// them the same text.
fn write_note(
    root: &Path,
    planned: &OnDisk,
    reads: &mut HashMap<String, String>,
    done: &[(String, String)],
    path: &str,
    content: &str,
) -> Result<(), String> {
    let abs = root.join(path);
    if let Some(dir) = abs.parent().filter(|d| !d.exists()) {
        crate::fileops::create_dir(root, dir).map_err(String::from)?;
    }
    let mut used = content.to_string();
    let mut seen = None;
    let again = |now: &str| {
        let Ok(next) = planned.replan(reads, path, now) else {
            return Again::Skip;
        };
        if done.iter().any(|(p, c)| next.content_of(p) != Some(c)) {
            return Again::Skip;
        }
        seen = Some(now.to_string());
        match next.content_of(path) {
            Some(next) => {
                used = next.to_string();
                Again::Write(used.clone())
            }
            None => Again::Keep,
        }
    };
    let read = reads.get(path).map(String::as_str);
    match write::rewrite_text_file(root, &abs, read, content, again)? {
        Rewritten::Skipped => Err(write::skipped(path)),
        Rewritten::Kept => Ok(()),
        Rewritten::Written => {
            if let Some(now) = seen {
                reads.insert(path.to_string(), now);
            }
            Ok(())
        }
    }
}

/// Moves the merged note to `.trash/`. When it changed since it was read, the target first gets
/// the new text; when that is not possible, the note stays.
fn trash_merged(
    root: &Path,
    planned: &OnDisk,
    reads: &HashMap<String, String>,
    done: &[(String, String)],
    source: &str,
) -> Result<(), String> {
    let now = read_note(root, source);
    if let Some(now) = now.filter(|now| reads.get(source) != Some(now)) {
        let next = planned.replan(reads, source, &now)?;
        // The first write is the target, the only one that holds the text of the source.
        let Some((target, written)) = done.first() else {
            return Err(write::skipped(source));
        };
        let content = next
            .content_of(target)
            .ok_or_else(|| write::skipped(source))?;
        write::replace_text_file(root, &root.join(target), written, content)
            .map_err(|_| write::skipped(source))?;
        if read_note(root, source) != Some(now) {
            return Err(write::skipped(source));
        }
    }
    crate::fileops::trash_path(root, &root.join(source))?;
    Ok(())
}

/// Writes the planned texts in one burst, the target first: when that fails nothing else is
/// touched. A later failure is reported after the rest was done, so no text is lost.
fn apply(root: &Path, planned: OnDisk) -> Result<Vec<Change>, String> {
    let mut reads = planned.plan.reads.clone();
    let mut done: Vec<(String, String)> = Vec::new();
    let mut failed = Vec::new();
    for (i, (path, content)) in planned.plan.writes.iter().enumerate() {
        match write_note(root, &planned, &mut reads, &done, path, content) {
            // What is on disk now, also when it was computed again.
            Ok(()) => done.push((
                path.clone(),
                read_note(root, path).unwrap_or_else(|| content.clone()),
            )),
            Err(e) if i == 0 => return Err(e),
            Err(e) => failed.push(e),
        }
    }
    // The text is in the target now, so a failed link rewrite does not hold back the trash.
    if let Some(source) = &planned.plan.trash {
        if let Err(e) = trash_merged(root, &planned, &reads, &done, source) {
            failed.push(e);
        }
    }
    if failed.is_empty() {
        Ok(planned.plan.changes)
    } else {
        Err(format!(
            "done, but not everything could be updated: {}",
            failed.join("; ")
        ))
    }
}

#[cfg(test)]
mod link_tests;
#[cfg(test)]
mod tests;
