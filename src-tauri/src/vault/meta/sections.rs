//! A note cut at its headings, for the `section:` search.

use std::ops::Range;

use super::{heading, mask, split_frontmatter, CodeLines};

/// The sections of `text` as ranges of 0-based line numbers: the text before the first heading and
/// each heading with the lines up to the next one of any level. The frontmatter is in none.
pub(crate) fn sections(text: &str) -> Vec<Range<usize>> {
    let text = text.strip_prefix('\u{feff}').unwrap_or(text);
    let body = split_frontmatter(text).map_or(text, |(_, body)| body);
    let first = text[..text.len() - body.len()].matches('\n').count();
    let mut out = Vec::new();
    let (mut start, mut end) = (first, first);
    let mut code = CodeLines::default();
    let mut in_comment = false;
    for line in body.lines() {
        if !code.is_code(line, in_comment) && heading(&mask(line, &mut in_comment).text).is_some() {
            if end > start {
                out.push(start..end);
            }
            start = end;
        }
        end += 1;
    }
    if end > start {
        out.push(start..end);
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_section_ends_at_the_next_heading_of_any_level() {
        let note = "intro\n# One\na\n### Three\nb\n## Two\n";
        assert_eq!(sections(note), [0..1, 1..3, 3..5, 5..6]);
        assert_eq!(
            sections("# Top\ntext"),
            std::iter::once(0..2).collect::<Vec<_>>()
        );
        assert_eq!(
            sections("no heading\n\ntext"),
            std::iter::once(0..3).collect::<Vec<_>>()
        );
    }

    #[test]
    fn the_frontmatter_is_in_no_section() {
        let note = "\u{feff}---\ntitle: x\n# yaml comment\n---\nintro\n# One";
        assert_eq!(sections(note), [4..5, 5..6]);
        assert!(sections("---\ntitle: x\n---\n").is_empty());
        assert!(sections("").is_empty());
    }

    #[test]
    fn a_hash_line_in_code_or_a_comment_is_no_heading() {
        let note = "# One\n```sh\n# no\n```\n> ~~~\n> # no\n> ~~~\n%%\n# no\n%%\n# Two";
        assert_eq!(sections(note), [0..10, 10..11]);
    }
}
