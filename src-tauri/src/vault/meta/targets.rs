//! What a line of prose holds besides text: web addresses, HTML tags and comments, and link
//! reference definitions. A `#` in one of them starts no tag, as in the reader (`markdown-it` with
//! `html` and `linkify`, see `markdown-renderer.ts`).

use std::ops::Range;
use std::sync::LazyLock;

use regex::Regex;

use super::file_links::reference_destination;
use super::heading;

/// `rest` (the prose `text` with its links blanked, of the same length) with the insides of the
/// addresses, HTML tags and comments and the targets of definitions blanked byte for byte.
pub(super) fn blank_targets(text: &str, rest: &str) -> String {
    let mut out = rest.as_bytes().to_vec();
    let spans = addresses_and_html(text)
        .into_iter()
        .chain(definitions(text));
    for byte in spans.flatten() {
        if out[byte] != b'\n' {
            out[byte] = b' ';
        }
    }
    // The spans end at the borders of chars, so nothing is replaced here.
    String::from_utf8(out).unwrap_or_else(|_| rest.to_string())
}

/// An escaped char, which starts none of the others, or one of them: `comment`, `tag` (or an
/// address in angle brackets) and `url`.
static TOKEN: LazyLock<Regex> = LazyLock::new(|| {
    // An address as `linkify-it` reads it after `http://`, `https://` and `ftp://`: brackets and
    // quotes belong to it in pairs, and most other punctuation ends it.
    let letter = r"[^\pZ\pP\p{Cc}<>｜]";
    let label = format!("{letter}(?:(?:{letter}|-)*{letter})?");
    let host = format!(r"(?:\[[0-9A-Fa-f:.]+\]|{label}(?:\.{label})*)(?::[0-9]{{1,5}})?");
    let pairs = [("(", ")"), ("[", "]"), ("{", "}")].map(|(open, close)| {
        let (open, close) = (regex::escape(open), regex::escape(close));
        let inner = format!(r"[^\pZ\p{{Cc}}{open}{close}]");
        (1..4).fold(format!("{open}{inner}*{close}"), |pair, _| {
            format!("{open}(?:{inner}|{pair})*{close}")
        })
    });
    let part = format!(
        r#"(?:{letter}|[\\/:%@#&=_~*,;!?-]|{}|"[^\pZ\p{{Cc}}"]+"|'[^\pZ\p{{Cc}}']+'|'(?:{letter}|-))"#,
        pairs.join("|")
    );
    let path = format!(r"[/?#](?:\.?{part}|\.{{2,}}:?[a-zA-Z0-9%/&])*");
    let attribute =
        r#"\s+[a-zA-Z_:][a-zA-Z0-9:._-]*(?:\s*=\s*(?:[^"'=<>`\x00-\x20]+|'[^']*'|"[^"]*"))?"#;
    Regex::new(&format!(
        r"(?s)\\.|(?P<comment><!--.*?-->)|(?P<tag><[a-zA-Z][a-zA-Z0-9-]*(?:{attribute})*\s*/?>|<[a-zA-Z][a-zA-Z0-9+.-]{{1,31}}:[^<>\x00-\x20]*>)|(?P<url>(?i:https?|ftp)://{host}{path})"
    ))
    .expect("a valid pattern")
});

/// The addresses, and the insides of HTML tags, comments and `<addresses>`: their angle brackets
/// stay, as a `#` right behind one starts no tag.
fn addresses_and_html(text: &str) -> Vec<Range<usize>> {
    let mut out = Vec::new();
    let mut at = 0;
    while let Some(found) = TOKEN.captures_at(text, at) {
        let whole = found.get(0).map_or(at..at + 1, |m| m.range());
        at = whole.end;
        let line_start = text[..whole.start].rfind('\n').map_or(0, |i| i + 1);
        if found.name("url").is_some() {
            // `xhttps://` is another scheme.
            let before = text[..whole.start].bytes().next_back();
            if !before.is_some_and(|b| b.is_ascii_alphanumeric() || b"+.-".contains(&b)) {
                out.push(whole);
            }
        } else if found.name("comment").is_some() || found.name("tag").is_some() {
            // Only a comment at the start of its line goes on behind a blank line.
            let block = found.name("comment").is_some()
                && text[line_start..whole.start].trim_start().is_empty();
            if block || !has_blank_line(&text[whole.clone()]) {
                out.push(whole.start + 1..whole.end - 1);
            } else {
                at = whole.start + 1;
            }
        }
    }
    out
}

fn has_blank_line(text: &str) -> bool {
    text.split('\n').skip(1).any(|line| line.trim().is_empty())
}

/// The targets and titles of the link reference definitions `[label]: target "title"`, also in
/// quotes and lists.
fn definitions(text: &str) -> Vec<Range<usize>> {
    static CONTAINERS: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(r"^(?:\s*>)*(\s*(?:[-*+]|[0-9]{1,9}[.)])\s)*").expect("a valid pattern")
    });
    static RULE: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r"^\s*(?:[-*_=]\s*){3,}$").expect("a valid pattern"));
    let mut out = Vec::new();
    let mut start = 0;
    // A definition does not interrupt a paragraph.
    let mut paragraph = false;
    for raw in text.split_inclusive('\n') {
        let line = raw.trim_end_matches('\n');
        let containers = CONTAINERS.captures(line);
        let item = containers.as_ref().is_some_and(|c| c.get(1).is_some());
        let from = containers.and_then(|c| c.get(0)).map_or(0, |m| m.end());
        let content = &line[from..];
        let target = reference_destination(content)
            .filter(|target| (item || !paragraph) && ends_definition(&content[target.end..]));
        if let Some(target) = target {
            out.push(start + from + target.start..start + line.len());
            paragraph = false;
        } else {
            paragraph =
                !content.trim().is_empty() && heading(content).is_none() && !RULE.is_match(line);
        }
        start += raw.len();
    }
    out
}

/// Whether nothing but one title follows the target of a definition.
fn ends_definition(after: &str) -> bool {
    let title = after.strip_prefix('>').unwrap_or(after).trim();
    let mut chars = title.chars();
    let close = match chars.next() {
        None => return true,
        Some('(') => ')',
        Some(quote) => quote,
    };
    chars.as_str().find(close) == Some(title.len().wrapping_sub(2))
}

#[cfg(test)]
mod tests {
    use crate::vault::meta::extract;

    /// The results are those of the reader: `tag.plugin.ts` in `createMarkdownRenderer`.
    #[test]
    fn targets_addresses_and_html_hold_no_tag() {
        for text in [
            "[a]: #x",
            "[a]: <#x>",
            "[a]: #x \"t #x\"",
            "> [a]: #x",
            "- [a]: #x",
            "# H\n[a]: #x\n[b]: #x",
            "<a href=\"#x\">x</a>",
            "text <a\n  href='#x'\n>x</a>",
            "y <span title=\"#x\">#x</span>",
            "<!-- #x -->",
            "<!-- a\n\n#x -->",
            "https://x.org/(#x)",
            "HTTPS://x.org/(#x)",
            "**ftp://x.org/(#x)**",
            "<https://x.org/(#x)>",
            "<obsidian://x/(#x)>",
            "https://x.org?(#x)",
            "http://localhost:80/(#x)",
            "http://1.2.3.4/{#x}",
            "https://x.org/ä[#x].",
            "https://x.org/\"#x\"",
            "https://x.org/'#x'",
            "https://x.org/a.(#x)",
            "https://x.org/()(#x)",
        ] {
            assert!(extract(text).tags.is_empty(), "{text}");
        }
    }

    #[test]
    fn a_tag_next_to_a_target_or_in_no_real_one_is_a_tag() {
        for text in [
            "[a]: #x 'b' #x",
            "text\n[a]: #x",
            "[^1]: #x",
            "[a]: b\n#x",
            "\\<a href=\"#x\">",
            "x < b #x > c",
            "y <a title=\"a\n\n#x\">",
            "y <!-- a\n\n#x -->",
            "<!-- a --> #x",
            "<a href=\"b\"> #x</a>",
            "(https://x.org/a) (#x)",
            "https://x.org/a #x",
            "https://x.org/(#x",
            "https://x.org/(a #x)",
            "https://x.org(#x)",
            "https://x.org/a...(#x)",
            "xhttps://x.org/(#x)",
            "\\https://x.org/(#x)",
            "x.org/(#x)",
            "[#x](a.md)",
        ] {
            assert_eq!(extract(text).tags, ["x"], "{text}");
        }
    }

    #[test]
    fn a_task_has_the_tags_of_its_line_only() {
        let tasks = extract("#a\n- [ ] one #b\n```\n#c\n```\n- [x] <a href=\"#d\">y</a> #e").tasks;
        let tags: Vec<_> = tasks.iter().map(|t| t.tags.join(" ")).collect();
        assert_eq!(tags, ["b", "e"]);
    }
}
