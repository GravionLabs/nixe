//! The destinations of Markdown links, and the uses of files besides wikilinks and Markdown
//! links to notes (#1613).

use std::sync::LazyLock;

use regex::Regex;

use super::super::resolve::is_markdown_path;

use super::{has_scheme, percent_decode, MarkdownLink};

/// The destination of `(…)` after `](` at `from`, whether nothing but a title follows it, and
/// the offset after the closing `)`.
pub(super) fn link_destination(line: &str, from: usize) -> Option<(String, bool, usize)> {
    let rest = &line[from..];
    let close = closing_paren(rest)?;
    let inside = rest[..close].trim();
    let (dest, after) = if let Some(angle) = inside.strip_prefix('<') {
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
    Some((dest.to_string(), well_formed, from + close + 1))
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
pub(super) fn markdown_link(dest: &str) -> Option<MarkdownLink> {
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
pub(super) fn file_link(dest: &str) -> Option<MarkdownLink> {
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

/// The destination of a link reference definition `[label]: dest "title"` (no footnote).
pub(super) fn reference_definition(line: &str) -> Option<MarkdownLink> {
    static DEFINITION: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(r#"^ {0,3}\[[^\]^][^\]]*\]:[ \t]*(<[^<>]*>|\S+)(?:[ \t]+["'(].*)?[ \t]*$"#)
            .expect("a valid pattern")
    });
    let dest = &DEFINITION.captures(line)?[1];
    file_link(dest.trim_start_matches('<').trim_end_matches('>'))
}

/// The `src` of every `<img>` and the `href` of every `<a>` in `html`, whose first line is the
/// line `first_line` of the note. `<!-- comments -->` are skipped.
pub(super) fn html_links(html: &str, first_line: usize, out: &mut Vec<MarkdownLink>) {
    static COMMENT: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r"(?s)<!--.*?-->").expect("a valid pattern"));
    static TAG: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(r#"(?i)<(img|a)\s((?:"[^"]*"|'[^']*'|[^<>"'])*)>"#).expect("a valid pattern")
    });
    static ATTRIBUTE: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(r#"([^\s"'=/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"']+)))?"#)
            .expect("a valid pattern")
    });
    let html = COMMENT.replace_all(html, |found: &regex::Captures| {
        "\n".repeat(found[0].matches('\n').count())
    });
    let (mut line, mut counted) = (first_line, 0);
    for tag in TAG.captures_iter(&html) {
        let at = tag.get(0).map_or(0, |m| m.start());
        line += html[counted..at].matches('\n').count();
        counted = at;
        let wanted = if tag[1].eq_ignore_ascii_case("a") {
            "href"
        } else {
            "src"
        };
        let value = ATTRIBUTE
            .captures_iter(&tag[2])
            .find(|a| a[1].eq_ignore_ascii_case(wanted))
            .and_then(|a| a.get(2).or(a.get(3)).or(a.get(4)));
        let link = value.and_then(|v| file_link(&v.as_str().trim().replace("&amp;", "&")));
        out.extend(link.map(|l| MarkdownLink { line, ..l }));
    }
}

#[cfg(test)]
mod tests {
    use super::super::extract;

    #[test]
    fn images_file_links_and_html_are_file_links() {
        let meta = extract(
            "![](assets/pic.png) ![n](Note.md \"t\") [r](files/r.pdf#page=2) [e](<a (1).png>)\n\
             [![](thumb.png)](full(2).png) [u](https://x.org/a.png) ![d](data:image/png;base64,a)\n\
             <img alt=\"src=no.png\" SRC=\"a%20b.png?&amp;\"> <A href='doc.zip'>z</A>\n\
             <img\n  src=multi.png\n/> <abbr href=\"no.png\">\n\
             [ref]: ref.pdf \"Title\"\n[^1]: no.pdf\n[s](#same) [f](folder/) [w](my pic.png)\n\
             `<img src=code.png>` <!-- <img src=comment.png> -->\n```\n<img src=fence.png>\n```\n",
        );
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
