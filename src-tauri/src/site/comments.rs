//! `%%comments%%` of a note, removed from its source before the site export renders it: a comment
//! over several lines or with Markdown inside is one span here, but several events of the parser.

use crate::vault::meta::{find_backtick_run, CodeLines};

/// `body` (a note without its frontmatter) without its `%%comments%%`, also those that span lines
/// or hold Markdown. A `%%` in a fenced code block (also in a quote or a list) or a code span
/// opens no comment; a line that
/// lies wholly inside a comment is dropped with its line break. An unclosed comment runs to the end.
pub(super) fn strip_comments(body: &str) -> String {
    let mut out = String::with_capacity(body.len());
    let mut code = CodeLines::default();
    let mut in_comment = false;
    for line in body.split_inclusive('\n') {
        if code.is_code(line, in_comment) {
            out.push_str(line);
            continue;
        }
        let mut i = 0;
        while i < line.len() {
            let rest = &line[i..];
            if in_comment {
                match rest.find("%%") {
                    Some(end) => {
                        in_comment = false;
                        i += end + 2;
                    }
                    None => break,
                }
            } else if rest.starts_with('`') {
                let n = rest.bytes().take_while(|b| *b == b'`').count();
                let end = find_backtick_run(&rest[n..], n).map_or(n, |close| n + close + n);
                out.push_str(&rest[..end]);
                i += end;
            } else if rest.starts_with("%%") {
                in_comment = true;
                i += 2;
            } else {
                let c = rest.chars().next().unwrap_or(' ');
                out.push(c);
                i += c.len_utf8();
            }
        }
    }
    out
}
