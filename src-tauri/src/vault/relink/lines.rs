//! The line-by-line rewrite of a note: the frontmatter, code and comments stay as they are.

use super::super::meta::{find_backtick_run, split_frontmatter, CodeLines};

/// `text` with the edits `find` returns for each line outside the frontmatter, code fences, code
/// spans and comments. `find` gets the line and the same line with code and comments blanked.
/// Returns the new text and the number of edits.
pub(in crate::vault) fn rewrite_lines(
    text: &str,
    mut find: impl FnMut(&str, &str) -> Vec<Edit>,
) -> (String, usize) {
    let mut edits = Vec::new();
    for (start, line, masked) in prose(text) {
        let mut found = find(line, &masked);
        found.sort_by_key(|e| e.start);
        edits.extend(found.into_iter().map(|e| Edit {
            start: start + e.start,
            end: start + e.end,
            text: e.text,
        }));
    }
    apply(text, edits)
}

/// Like `rewrite_lines`, for what spans lines: `find` gets the whole text with the frontmatter,
/// code and comments blanked byte for byte, and returns its edits in the order of the text.
pub(super) fn rewrite_whole(text: &str, find: impl FnOnce(&str) -> Vec<Edit>) -> (String, usize) {
    let mut bytes: Vec<u8> = text
        .bytes()
        .map(|b| if matches!(b, b'\n' | b'\r') { b } else { b' ' })
        .collect();
    for (start, _, masked) in prose(text) {
        bytes[start..start + masked.len()].copy_from_slice(masked.as_bytes());
    }
    // Every byte is one of a whole masked line or an ASCII byte, so this stays valid UTF-8.
    let masked = String::from_utf8(bytes).unwrap_or_else(|_| text.to_string());
    apply(text, find(&masked))
}

/// The lines of `text` that are neither frontmatter nor code: the offset, the line without its
/// break and the line with code spans and comments blanked.
fn prose(text: &str) -> Vec<(usize, &str, String)> {
    let bom = if text.starts_with('\u{feff}') {
        '\u{feff}'.len_utf8()
    } else {
        0
    };
    let body_start =
        bom + split_frontmatter(&text[bom..]).map_or(0, |(_, body)| text.len() - bom - body.len());
    let mut out = Vec::new();
    let mut code = CodeLines::default();
    let mut in_comment = false;
    let mut start = body_start;
    for raw in text[body_start..].split_inclusive('\n') {
        let line = raw.trim_end_matches(['\n', '\r']);
        if !code.is_code(line, in_comment) {
            out.push((start, line, mask(line, &mut in_comment)));
        }
        start += raw.len();
    }
    out
}

/// `text` with `edits`, which are sorted and do not overlap, and their number.
fn apply(text: &str, edits: Vec<Edit>) -> (String, usize) {
    let mut out = String::with_capacity(text.len() + 64);
    let mut at = 0;
    for e in &edits {
        out.push_str(&text[at..e.start]);
        out.push_str(&e.text);
        at = e.end;
    }
    out.push_str(&text[at..]);
    (out, edits.len())
}

/// `line` with code spans and `%%comments%%` replaced by spaces; same byte length, so offsets
/// in the result are offsets in `line`. `in_comment` carries a comment across lines.
fn mask(line: &str, in_comment: &mut bool) -> String {
    let mut bytes = line.as_bytes().to_vec();
    let mut i = 0;
    while i < bytes.len() {
        if *in_comment {
            let end = line[i..].find("%%").map(|e| i + e + 2);
            let stop = end.unwrap_or(bytes.len());
            bytes[i..stop].fill(b' ');
            *in_comment = end.is_none();
            i = stop;
        } else if bytes[i] == b'`' {
            let n = bytes[i..].iter().take_while(|b| **b == b'`').count();
            match find_backtick_run(&line[i + n..], n) {
                Some(close) => {
                    let end = i + n + close + n;
                    bytes[i..end].fill(b' ');
                    i = end;
                }
                None => i += n,
            }
        } else if bytes[i..].starts_with(b"%%") {
            *in_comment = true;
            bytes[i..i + 2].fill(b' ');
            i += 2;
        } else {
            i += 1;
        }
    }
    // Only whole characters were blanked (the delimiters are ASCII), so this stays valid UTF-8.
    String::from_utf8(bytes).unwrap_or_else(|_| line.to_string())
}

pub(in crate::vault) struct Edit {
    pub start: usize,
    pub end: usize,
    pub text: String,
}
