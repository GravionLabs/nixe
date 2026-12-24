//! The destinations of Markdown links, and the uses of files besides wikilinks and Markdown
//! links to notes (#1613). The index and the rename rewrite (`vault::relink`) find the
//! destinations with the same functions.

use std::ops::Range;

use std::sync::LazyLock;

use regex::Regex;

use super::super::resolve::is_markdown_path;

use super::{has_scheme, percent_decode, MarkdownLink};

/// The span of the destination of `(…)` after `](` at `from`, whether nothing but a title
/// follows it, and the offset after the closing `)`.
pub(in crate::vault) fn link_destination(
    line: &str,
    from: usize,
) -> Option<(Range<usize>, bool, usize)> {
    let rest = &line[from..];
    let close = closing_paren(rest)?;
    let inside = rest[..close].trim();
    let mut start = from + close - rest[..close].trim_start().len();
    let (dest, after) = if let Some(angle) = inside.strip_prefix('<') {
        start += 1;
        angle.split_once('>').unwrap_or((angle, ""))
    } else {
        inside
            .split_once(char::is_whitespace)
            .unwrap_or((inside, ""))
    };
    let well_formed = matches!(
        after.trim_start().chars().next(),
        None | Some('"' | '\'' | '(')
    );
    Some((start..start + dest.len(), well_formed, from + close + 1))
}

/// The offset of the `)` that closes a destination: a path may hold brackets (`shot (1).png`).
fn closing_paren(rest: &str) -> Option<usize> {
    if let Some(angle) = rest.trim_start().strip_prefix('<') {
        if let Some(end) = angle.find('>') {
            let after = rest.len() - angle.len() + end;
            return rest[after..].find(')').map(|at| after + at);
        }
    }
    let mut depth = 0usize;
    for (at, byte) in rest.bytes().enumerate() {
        match byte {
            b'(' => depth += 1,
            b')' if depth == 0 => return Some(at),
            b')' => depth -= 1,
            _ => {}
        }
    }
    rest.find(')')
}

/// A Markdown link to a note.
pub(in crate::vault) fn markdown_link(dest: &str) -> Option<MarkdownLink> {
    if has_scheme(dest) {
        return None;
    }
    let (path, fragment) = match dest.split_once('#') {
        Some((p, f)) => (p, Some(f)),
        None => (dest, None),
    };
    let path = percent_decode(path);
    if !is_markdown_path(&path) {
        return None;
    }
    Some(MarkdownLink {
        target: path,
        heading: fragment.filter(|f| !f.is_empty()).map(str::to_string),
        line: 0,
    })
}

/// A link to any path of the vault: no URL, no folder, no `#heading` of the note itself.
pub(in crate::vault) fn file_link(dest: &str) -> Option<MarkdownLink> {
    if has_scheme(dest) || dest.starts_with("//") {
        return None;
    }
    let (path, fragment) = match dest.split_once('#') {
        Some((p, f)) => (p, Some(f)),
        None => (dest, None),
    };
    let path = percent_decode(path);
    if matches!(path.as_str(), "" | "." | "..") || path.ends_with('/') {
        return None;
    }
    Some(MarkdownLink {
        target: path,
        heading: fragment.filter(|f| !f.is_empty()).map(str::to_string),
        line: 0,
    })
}

/// The span of the destination of a link reference definition `[label]: dest "title"` (no
/// footnote), without angle brackets.
pub(in crate::vault) fn reference_destination(line: &str) -> Option<Range<usize>> {
    static DEFINITION: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(r#"^ {0,3}\[[^\]^][^\]]*\]:[ \t]*(<[^<>]*>|\S+)(?:[ \t]+["'(].*)?[ \t]*$"#)
            .expect("a valid pattern")
    });
    let found = DEFINITION.captures(line)?.get(1)?;
    let dest = found.as_str().trim_start_matches('<');
    let start = found.end() - dest.len();
    Some(start..start + dest.trim_end_matches('>').len())
}

/// The link of a link reference definition.
pub(super) fn reference_definition(line: &str) -> Option<MarkdownLink> {
    file_link(&line[reference_destination(line)?])
}

/// The value of the `src` of every `<img>` and the `href` of every `<a>` in `html`: the offset
/// of the tag and the span of the value without the whitespace around it. `<!-- comments -->`
/// are skipped.
pub(in crate::vault) fn html_destinations(html: &str) -> Vec<(usize, Range<usize>)> {
    static COMMENT: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r"(?s)<!--.*?-->").expect("a valid pattern"));
    static TAG: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(r#"(?i)<(img|a)\s((?:"[^"]*"|'[^']*'|[^<>"'])*)>"#).expect("a valid pattern")
    });
    static ATTRIBUTE: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(r#"([^\s"'=/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"']+)))?"#)
            .expect("a valid pattern")
    });
    // Blanked byte for byte, so the offsets stay those of `html`.
    let html = COMMENT.replace_all(html, |found: &regex::Captures| {
        found[0]
            .bytes()
            .map(|b| if b == b'\n' { '\n' } else { ' ' })
            .collect::<String>()
    });
    let mut out = Vec::new();
    for tag in TAG.captures_iter(&html) {
        let at = tag.get(0).map_or(0, |m| m.start());
        let wanted = if tag[1].eq_ignore_ascii_case("a") {
            "href"
        } else {
            "src"
        };
        let Some(attributes) = tag.get(2) else {
            continue;
        };
        let value = ATTRIBUTE
            .captures_iter(attributes.as_str())
            .find(|a| a[1].eq_ignore_ascii_case(wanted))
            .and_then(|a| a.get(2).or(a.get(3)).or(a.get(4)));
        if let Some(value) = value {
            let text = value.as_str();
            let start = attributes.start() + value.start() + text.len() - text.trim_start().len();
            out.push((at, start..start + text.trim().len()));
        }
    }
    out
}

/// The links of `html_destinations`; the first line of `html` is the line `first_line` of the
/// note.
pub(super) fn html_links(html: &str, first_line: usize, out: &mut Vec<MarkdownLink>) {
    let (mut line, mut counted) = (first_line, 0);
    for (at, value) in html_destinations(html) {
        line += html[counted..at].matches('\n').count();
        counted = at;
        let link = file_link(&html[value].replace("&amp;", "&"));
        out.extend(link.map(|l| MarkdownLink { line, ..l }));
    }
}

/// Every form of a file link, between texts that are none; the rename rewrite is tested on the
/// same note.
#[cfg(test)]
pub(in crate::vault) const FORMS: &str =
    "![](assets/pic.png) ![n](Note.md \"t\") [r](files/r.pdf#page=2) [e](<a (1).png>)\n\
             [![](thumb.png)](full(2).png) [u](https://x.org/a.png) ![d](data:image/png;base64,a)\n\
             <img alt=\"src=no.png\" SRC=\"a%20b.png?&amp;\"> <A href='doc.zip'>z</A>\n\
             <img\n  src=multi.png\n/> <abbr href=\"no.png\">\n\
             [ref]: ref.pdf \"Title\"\n[^1]: no.pdf\n[s](#same) [f](folder/) [w](my pic.png)\n\
             `<img src=code.png>` <!-- <img src=comment.png> -->\n```\n<img src=fence.png>\n```\n";

#[cfg(test)]
mod tests {
    use super::super::extract;
    use super::FORMS;

    #[test]
    fn images_file_links_and_html_are_file_links() {
        let meta = extract(FORMS);
        let mut got: Vec<(&str, usize)> = meta
            .file_links
            .iter()
            .map(|l| (l.target.as_str(), l.line))
            .collect();
        got.sort_by_key(|(_, line)| *line);
        assert_eq!(
            got,
            [
                ("assets/pic.png", 1),
                ("Note.md", 1),
                ("files/r.pdf", 1),
                ("a (1).png", 1),
                ("thumb.png", 2),
                ("full(2).png", 2),
                ("a b.png?&", 3),
                ("doc.zip", 3),
                ("multi.png", 4),
                ("ref.pdf", 7),
            ]
        );
        assert!(meta.markdown_links.is_empty());
    }
}
