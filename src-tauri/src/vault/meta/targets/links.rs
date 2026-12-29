//! The targets and titles of links and link reference definitions in a paragraph, which may span
//! several lines. The rules are those of `markdown-it`.

use std::ops::Range;

/// The insides of the parentheses of the links `[text](target "title")` in `place`. `rest` is
/// `text` with its wikilinks blanked; in the ranges `html` nothing is a bracket.
pub(super) fn link_targets(
    text: &str,
    rest: &str,
    place: Range<usize>,
    html: &[Range<usize>],
) -> Vec<Range<usize>> {
    let bytes = &text.as_bytes()[..place.end];
    let mut out = Vec::new();
    let mut open: Vec<Bracket> = Vec::new();
    let mut html = html.iter().skip_while(|r| r.start < place.start).peekable();
    let mut at = place.start;
    while at < bytes.len() {
        while html.next_if(|r| r.start < at).is_some() {}
        if let Some(tag) = html.next_if(|r| r.start == at) {
            at = tag.end;
            continue;
        }
        let image = at > place.start && bytes[at - 1] == b'!';
        match bytes[at] {
            b'\\' => at += 1,
            b'[' if rest.as_bytes()[at] == b' ' => {
                // A wikilink.
                if !image {
                    no_link_around(&mut open);
                }
                at += text[at..place.end].find("]]").map_or(0, |end| end + 1);
            }
            b'[' => open.push(Bracket { image, link: true }),
            b']' => {
                let end = open
                    .pop()
                    .filter(|bracket| bracket.link && bytes.get(at + 1) == Some(&b'('))
                    .and_then(|bracket| Some((bracket, link_end(bytes, at + 2)?)));
                if let Some((bracket, end)) = end {
                    out.push(at + 2..end);
                    if !bracket.image {
                        no_link_around(&mut open);
                    }
                    at = end;
                }
            }
            _ => {}
        }
        at += 1;
    }
    out
}

/// An open `[`.
struct Bracket {
    /// It is the one of `![`.
    image: bool,
    /// It can still start a link.
    link: bool,
}

/// A link holds no other link, but an image may.
fn no_link_around(open: &mut [Bracket]) {
    let around = open.iter_mut().rev().take_while(|bracket| !bracket.image);
    around.for_each(|bracket| bracket.link = false);
}

/// The offset of the `)` that ends the link whose target starts at `at`.
fn link_end(bytes: &[u8], at: usize) -> Option<usize> {
    let target = target_end(bytes, skip_blanks(bytes, at))?;
    let mut end = skip_blanks(bytes, target);
    if end > target {
        end = title_end(bytes, end).map_or(end, |title| skip_blanks(bytes, title));
    }
    (bytes.get(end) == Some(&b')')).then_some(end)
}

/// The targets and titles of the definitions `[label]: target "title"` at the start of `place`.
pub(super) fn definitions(text: &str, place: &Range<usize>) -> Vec<Range<usize>> {
    let bytes = &text.as_bytes()[..place.end];
    let mut out = Vec::new();
    let mut at = place.start;
    while let Some(found) = definition(bytes, at) {
        at = found.end;
        out.push(found);
    }
    out
}

/// The end of the definition at the start of `text`.
pub(in crate::vault::meta) fn definition_end(text: &str) -> Option<usize> {
    definition(text.as_bytes(), 0).map(|found| found.end)
}

/// Whether the definition at the `[` that `text` starts with may go on in the next line.
pub(in crate::vault::meta) fn definition_may_go_on(text: &str) -> bool {
    let bytes = text.as_bytes();
    let is_open = |at, close| closing(bytes, at, close, b"").is_none();
    let Some(close) = closing(bytes, 1, b']', b"[") else {
        return is_open(1, b'[');
    };
    if bytes.get(close + 1) != Some(&b':') {
        return false;
    }
    let start = skip_blanks(bytes, close + 2);
    let Some(target) = target_end(bytes, start) else {
        return false;
    };
    let title = skip_blanks(bytes, target);
    match bytes.get(title) {
        // Its target or its title may stand in the next line.
        None => true,
        Some(_) if title == target => false,
        Some(b'(') => is_open(title + 1, b')') && is_open(title + 1, b'('),
        Some(quote @ (b'"' | b'\'')) => is_open(title + 1, *quote),
        Some(_) => false,
    }
}

fn definition(bytes: &[u8], at: usize) -> Option<Range<usize>> {
    let label = skip_blanks(bytes, at) + 1;
    // `[^1]:` is a footnote.
    if bytes.get(label - 1) != Some(&b'[') || matches!(bytes.get(label), Some(b'^' | b']')) {
        return None;
    }
    let close = closing(bytes, label, b']', b"[")?;
    if bytes.get(close + 1) != Some(&b':') {
        return None;
    }
    let start = skip_blanks(bytes, close + 2);
    let target = target_end(bytes, start).filter(|&end| end > start)?;
    let title = skip_blanks(bytes, target);
    let end = (title > target)
        .then(|| title_end(bytes, title))
        .flatten()
        .and_then(|end| line_end(bytes, end))
        .or_else(|| line_end(bytes, target))?;
    Some(start..end)
}

/// The end of the line when only blanks follow `at` in it.
fn line_end(bytes: &[u8], at: usize) -> Option<usize> {
    let blanks = bytes[at..].iter().take_while(|b| matches!(b, b' ' | b'\t'));
    let end = at + blanks.count();
    matches!(bytes.get(end), None | Some(b'\n')).then_some(end)
}

fn skip_blanks(bytes: &[u8], at: usize) -> usize {
    let blanks = bytes[at.min(bytes.len())..]
        .iter()
        .take_while(|b| matches!(b, b' ' | b'\t' | b'\n'));
    at + blanks.count()
}

/// The end of the target at `at`: `<…>`, or a text without blanks whose parentheses are in pairs.
/// It may be empty.
fn target_end(bytes: &[u8], at: usize) -> Option<usize> {
    if bytes.get(at) == Some(&b'<') {
        return closing(bytes, at + 1, b'>', b"<\n").map(|end| end + 1);
    }
    let mut depth = 0usize;
    let mut end = at;
    while let Some(byte) = bytes.get(end) {
        match byte {
            0..=b' ' | 0x7f => break,
            b'\\' if bytes.get(end + 1).is_some_and(|b| b.is_ascii_punctuation()) => end += 1,
            b'(' => depth += 1,
            b')' if depth == 0 => break,
            b')' => depth -= 1,
            _ => {}
        }
        end += 1;
    }
    (depth == 0).then_some(end)
}

/// The end of the title at `at`.
fn title_end(bytes: &[u8], at: usize) -> Option<usize> {
    let end = match bytes.get(at)? {
        b'(' => closing(bytes, at + 1, b')', b"("),
        quote @ (b'"' | b'\'') => closing(bytes, at + 1, *quote, b""),
        _ => None,
    };
    end.map(|end| end + 1)
}

/// The offset of the first `close` from `at` on, unless one of `none_of` stands before it. A
/// backslash escapes the next char.
fn closing(bytes: &[u8], mut at: usize, close: u8, none_of: &[u8]) -> Option<usize> {
    while let Some(byte) = bytes.get(at) {
        if *byte == close {
            return Some(at);
        }
        if none_of.contains(byte) {
            return None;
        }
        at += if *byte == b'\\' { 2 } else { 1 };
    }
    None
}
