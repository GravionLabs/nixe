//! The line-by-line rewrite of a note: the frontmatter, code and comments stay as they are.

use super::super::meta::{closes_fence, find_backtick_run, opens_fence};
use super::super::meta::{split_frontmatter, Fence};

/// `text` with the edits `find` returns for each line outside the frontmatter, code fences, code
/// spans and comments. `find` gets the line and the same line with code and comments blanked.
/// Returns the new text and the number of edits.
pub(in crate::vault) fn rewrite_lines(
    text: &str,
    mut find: impl FnMut(&str, &str) -> Vec<Edit>,
) -> (String, usize) {
    let (bom, text) = match text.strip_prefix('\u{feff}') {
        Some(rest) => ("\u{feff}", rest),
        None => ("", text),
    };
    let body_start = split_frontmatter(text).map_or(0, |(_, body)| text.len() - body.len());
    let mut out = String::with_capacity(text.len() + 64);
    out.push_str(bom);
    out.push_str(&text[..body_start]);
    let mut fence: Option<Fence> = None;
    let mut in_comment = false;
    let mut total = 0;
    for raw in text[body_start..].split_inclusive('\n') {
        let line = raw.trim_end_matches(['\n', '\r']);
        let ending = &raw[line.len()..];
        if let Some(open) = &fence {
            if closes_fence(line, open) {
                fence = None;
            }
            out.push_str(raw);
            continue;
        }
        if !in_comment {
            if let Some(open) = opens_fence(line) {
                fence = Some(open);
                out.push_str(raw);
                continue;
            }
        }
        let masked = mask(line, &mut in_comment);
        let mut edits = find(line, &masked);
        total += edits.len();
        edits.sort_by_key(|e| e.start);
        let mut at = 0;
        for e in &edits {
            out.push_str(&line[at..e.start]);
            out.push_str(&e.text);
            at = e.end;
        }
        out.push_str(&line[at..]);
        out.push_str(ending);
    }
    (out, total)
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
