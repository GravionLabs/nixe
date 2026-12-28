//! What a tag is: the one grammar of the index (`super::extract`) and of the rename of a tag
//! (`vault::retag`).

use std::ops::Range;

use super::targets::blank_targets;
use super::{mask, scan_links, split_frontmatter, CodeLines, NoteMeta};

fn is_tag_char(c: char) -> bool {
    c.is_alphabetic() || c.is_numeric() || matches!(c, '_' | '-' | '/')
}

/// Whether the frontmatter property `key` holds tags.
pub(in crate::vault) fn is_tag_key(key: &str) -> bool {
    matches!(key.to_lowercase().as_str(), "tags" | "tag")
}

/// The places of the names (without `#`) of the tags of a text whose code, comments and links are
/// blanked. Obsidian `#tag`: nested with `/`, unicode letters, at least one non-digit. Mirrors
/// `tag.plugin.ts`.
fn scan_tags(line: &str) -> impl Iterator<Item = Range<usize>> + '_ {
    let mut previous: Option<char> = None;
    let mut at = 0;
    std::iter::from_fn(move || {
        while let Some(c) = line[at..].chars().next() {
            at += c.len_utf8();
            let starts =
                c == '#' && previous.is_none_or(|p| p.is_whitespace() || "([{\"'".contains(p));
            previous = Some(c);
            if !starts {
                continue;
            }
            let name = name_at_start(&line[at..]);
            if let Some(last) = name.chars().last() {
                previous = Some(last);
                let place = at..at + name.len();
                at = place.end;
                return Some(place);
            }
        }
        None
    })
}

/// The name of the tag whose `#` stands in front of `rest`; empty when it is no tag.
fn name_at_start(rest: &str) -> &str {
    let end = rest.find(|c| !is_tag_char(c)).unwrap_or(rest.len());
    let name = rest[..end].trim_end_matches(['-', '/']);
    let has_letter = name
        .chars()
        .any(|c| !c.is_numeric() && !matches!(c, '-' | '/' | '_'));
    if has_letter && name.split('/').all(|part| !part.is_empty()) {
        name
    } else {
        ""
    }
}

/// `name`, without a leading `#`, when `#name` is one whole tag; else an error that says why not.
pub(in crate::vault) fn tag_name(name: &str) -> Result<&str, String> {
    let name = name.strip_prefix('#').unwrap_or(name);
    if name.is_empty() {
        return Err("a tag needs a name".into());
    }
    if name.contains(char::is_whitespace) {
        return Err(format!("\"{name}\" is no tag: a tag has no blanks"));
    }
    if let Some(c) = name.chars().find(|c| !is_tag_char(*c)) {
        return Err(format!("\"{name}\" is no tag: a tag cannot have {c:?}"));
    }
    if name.split('/').any(str::is_empty) {
        return Err(format!(
            "\"{name}\" is no tag: a part between the slashes is empty"
        ));
    }
    if name.ends_with('-') {
        return Err(format!("\"{name}\" is no tag: a tag does not end with '-'"));
    }
    if name_at_start(name) != name {
        return Err(format!("\"{name}\" is no tag: a tag needs a letter"));
    }
    Ok(name)
}

/// The prose lines of a body at their line offsets, the others empty: an HTML tag may span several.
#[derive(Default)]
pub(super) struct Prose<'a> {
    /// The lines without comments and code.
    pub text: String,
    /// `text` with its links blanked, of the same length.
    rest: String,
    /// The same lines as they stand in the note; a line of code is empty.
    sources: Vec<Source<'a>>,
}

/// A line of the body as it stands in the note.
#[derive(Clone, Copy, Default)]
pub(super) struct Source<'a> {
    pub line: &'a str,
    /// A comment of an earlier line is still open where it starts.
    pub in_comment: bool,
}

/// A tag of [`Prose`].
pub(super) struct ProseTag {
    pub name: String,
    /// The offset of its line in the body.
    pub line: usize,
    /// Where `name` stands in that line of the prose.
    at: Range<usize>,
}

impl<'a> Prose<'a> {
    /// Adds the line `offset` of the body: `source`, `plain` without its comments and code, and
    /// `rest` with its links blanked too.
    pub(super) fn push(&mut self, offset: usize, source: Source<'a>, plain: &str, rest: &str) {
        let breaks = offset - self.sources.len().saturating_sub(1);
        for (text, line) in [(&mut self.text, plain), (&mut self.rest, rest)] {
            text.extend(std::iter::repeat_n('\n', breaks));
            text.push_str(line);
        }
        self.sources.resize(offset, Source::default());
        self.sources.push(source);
    }

    /// The tags in the order of the text.
    pub(super) fn tags(&self) -> Vec<ProseTag> {
        if !self.rest.contains('#') {
            return Vec::new();
        }
        let rest = blank_targets(&self.text, &self.rest, &self.sources);
        let (mut line, mut line_start) = (0, 0);
        scan_tags(&rest)
            .map(|at| {
                let between = &rest[line_start..at.start];
                line += between.matches('\n').count();
                line_start += between.rfind('\n').map_or(0, |i| i + 1);
                ProseTag {
                    name: rest[at.clone()].to_string(),
                    line,
                    at: at.start - line_start..at.end - line_start,
                }
            })
            .collect()
    }
}

/// A tag in the body of a note.
pub(in crate::vault) struct BodyTag {
    pub name: String,
    /// Where the bytes of `name` stand in the note: one place, or several when a `%%comment%%`
    /// stands inside the tag.
    pub places: Vec<Range<usize>>,
}

/// The tags that the index sees in the body of the note `text`, in the order of the text.
pub(in crate::vault) fn body_tags(text: &str) -> Vec<BodyTag> {
    let bare = text.strip_prefix('\u{feff}').unwrap_or(text);
    let body = split_frontmatter(bare).map_or(bare, |(_, body)| body);
    let mut prose = Prose::default();
    // Where each line starts in the note, and what `mask` left out of it.
    let mut lines = Vec::new();
    let mut code = CodeLines::default();
    let mut in_comment = false;
    let mut start = text.len() - body.len();
    for (offset, raw) in body.split_inclusive('\n').enumerate() {
        // `lines` drops the line break as it does for the index.
        let line = raw.lines().next().unwrap_or("");
        let mut left_out = Vec::new();
        if !code.is_code(line, in_comment) {
            let source = Source { line, in_comment };
            let masked = mask(line, &mut in_comment);
            let rest = scan_links(&masked.plain, &mut NoteMeta::default(), false);
            prose.push(offset, source, &masked.plain, &rest);
            left_out = masked.left_out;
        }
        lines.push((start, left_out));
        start += raw.len();
    }
    let tags = prose.tags().into_iter().map(|tag| {
        let (start, left_out) = &lines[tag.line];
        BodyTag {
            places: places(left_out, &tag.at, *start),
            name: tag.name,
        }
    });
    tags.collect()
}

/// Where the bytes `range` of a masked line stand in the note, whose line starts at `start`;
/// `left_out` is that of `Masked`.
fn places(left_out: &[(usize, usize)], range: &Range<usize>, start: usize) -> Vec<Range<usize>> {
    let mut shift = start;
    let mut from = range.start;
    let mut out = Vec::new();
    for (at, left_out) in left_out {
        if *at >= range.end {
            break;
        }
        if *at > from {
            out.push(from + shift..at + shift);
            from = *at;
        }
        shift = start + left_out;
    }
    out.push(from + shift..range.end + shift);
    out
}
