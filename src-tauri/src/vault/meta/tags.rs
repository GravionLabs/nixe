//! What a tag is: the one grammar of the index (`super::extract`) and of the rename of a tag
//! (`vault::retag`).

use std::ops::Range;

use super::{mask, scan_links, split_frontmatter, CodeLines, Masked, NoteMeta};

fn is_tag_char(c: char) -> bool {
    c.is_alphabetic() || c.is_numeric() || matches!(c, '_' | '-' | '/')
}

/// Whether the frontmatter property `key` holds tags.
pub(in crate::vault) fn is_tag_key(key: &str) -> bool {
    matches!(key.to_lowercase().as_str(), "tags" | "tag")
}

/// The places of the names (without `#`) of the tags of a line whose code, comments and links are
/// blanked. Obsidian `#tag`: nested with `/`, unicode letters, at least one non-digit. Mirrors
/// `tag.plugin.ts`.
pub(super) fn scan_tags(line: &str) -> impl Iterator<Item = Range<usize>> + '_ {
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
    let mut out = Vec::new();
    let mut code = CodeLines::default();
    let mut in_comment = false;
    let mut start = text.len() - body.len();
    for raw in body.split_inclusive('\n') {
        // `lines` drops the line break as it does for the index.
        let line = raw.lines().next().unwrap_or("");
        if !code.is_code(line, in_comment) {
            let masked = mask(line, &mut in_comment);
            let rest = scan_links(&masked.plain, &mut NoteMeta::default(), false);
            out.extend(scan_tags(&rest).map(|name| BodyTag {
                name: rest[name.clone()].to_string(),
                places: places(&masked, &name, start),
            }));
        }
        start += raw.len();
    }
    out
}

/// Where the bytes `range` of `masked.plain` stand in the note whose line starts at `start`.
fn places(masked: &Masked, range: &Range<usize>, start: usize) -> Vec<Range<usize>> {
    let mut shift = start;
    let mut from = range.start;
    let mut out = Vec::new();
    for (at, left_out) in &masked.left_out {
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
