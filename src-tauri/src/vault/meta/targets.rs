//! What a line of prose holds besides text: web addresses, HTML tags and comments, and link
//! reference definitions. A `#` in one of them starts no tag, as in the reader (`markdown-it` with
//! `html` and `linkify`, see `markdown-renderer.ts`).

use std::ops::Range;
use std::sync::LazyLock;

use regex::Regex;

use super::prose::Prose;
use links::{definitions, link_targets};

pub(super) mod links;

/// The text of `prose` with its links, the insides of the addresses, HTML tags and comments and the
/// targets of links and definitions blanked byte for byte.
/// `scan_links` reads one line; here a link, a definition or a tag may span the lines of a paragraph.
pub(super) fn blank_targets(prose: &Prose) -> String {
    let Prose { text, rest, .. } = prose;
    let mut out = rest.as_bytes().to_vec();
    let (mut spans, html) = addresses_and_html(prose);
    for place in &prose.places {
        spans.extend(definitions(text, place));
    }
    for place in prose.places.iter().chain(&prose.cells) {
        spans.extend(link_targets(text, rest, place.clone(), &html));
    }
    // Their angle brackets stay, as a `#` right behind one starts no tag.
    spans.extend(html.into_iter().map(|tag| tag.start + 1..tag.end - 1));
    for byte in spans.into_iter().flatten() {
        if out[byte] != b'\n' {
            out[byte] = b' ';
        }
    }
    // The spans end at the borders of chars, so nothing is replaced here.
    String::from_utf8(out).unwrap_or_else(|_| rest.clone())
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

/// The addresses, and the HTML tags, comments and `<addresses>`.
fn addresses_and_html(prose: &Prose) -> (Vec<Range<usize>>, Vec<Range<usize>>) {
    let text = &prose.text;
    let (mut addresses, mut html) = (Vec::new(), Vec::new());
    let mut at = 0;
    while let Some(found) = TOKEN.captures_at(text, at) {
        let whole = found.get(0).map_or(at..at + 1, |m| m.range());
        at = whole.end;
        if found.name("url").is_some() {
            // `xhttps://` is another scheme.
            let before = text[..whole.start].bytes().next_back();
            if !before.is_some_and(|b| b.is_ascii_alphanumeric() || b"+.-".contains(&b)) {
                addresses.push(whole);
            }
        } else if found.name("comment").is_some() || found.name("tag").is_some() {
            let is_block = prose.is_block(&whole);
            // A comment that starts its line is a block of its own and goes on behind a blank line.
            let is_one = if found.name("comment").is_some() && prose.starts_line(whole.start) {
                is_block
            } else {
                prose.is_in_one(&whole) || (is_block && !has_blank_line(&text[whole.clone()]))
            };
            if is_one {
                html.push(whole);
            } else {
                at = whole.start + 1;
            }
        }
    }
    (addresses, html)
}

fn has_blank_line(text: &str) -> bool {
    text.split('\n').skip(1).any(|line| line.trim().is_empty())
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
            "text <a\n  href='#x'\n    >x</a>",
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

    /// As above, the results are those of the reader.
    #[test]
    fn a_target_on_another_line_of_its_paragraph_holds_no_tag() {
        for text in [
            "see [the part\nabout it](#x)",
            "[t](\n#x)",
            "[t\ny](a.md \"#x\")",
            "[t\ny](a.md 'b\n#x\nc')",
            "[t\ny]( <a b>\n(#x) )",
            "[t\ny](a(#x))",
            "[a [b]\nc](#x)",
            "[![i](a.png)\nb](#x)",
            "[a <b title=\"]\">\nc](#x)",
            "[a \\]\nc](#x)",
            "[ä\nö](#x)",
            "[a\n3. b](#x)",
            "- [a\n  b](#x)",
            "> [a\n> b](#x)",
            "> [a\nb](#x)",
            "- > [a\n  > b](#x)",
            "[a]:\n#x",
            "[a\nb]: #x",
            "[a]: b\n\"#x\"",
            "[a]: b 'c\n#x\nd'\n[e]:\n#x",
            "> [a]:\n> #x",
            "> <a\n> href=\"#x\">y</a>",
            "> <!-- a\n>\n> #x -->",
        ] {
            assert!(extract(text).tags.is_empty(), "{text}");
        }
    }

    #[test]
    fn a_tag_behind_the_end_of_a_paragraph_or_link_is_a_tag() {
        for text in [
            "[a\n\nb](#x)",
            "[a\n- b](#x)",
            "1. [a\n2. b](#x)",
            "[a\n> b](#x)",
            "[a\n***\nb](#x)",
            "[a\n---\nb](#x)",
            "# [a\nb](#x)",
            "[a\n# b](#x)",
            "[a [b](c)\nd](#x)",
            "[a [[b]]\nd](#x)",
            "\\[a\nb](#x)",
            "[a\nb](c #x)",
            "[a\nb](c) #x",
            "[#x\nb](c)",
            "[a]:\n\n#x",
            "[a]: b\n\"#x\" c",
            "[^1]:\n#x",
            "> <!-- a\nb #x -->",
            "text <a\n  href='#x'\n>y</a>",
            "y <a\n> title=\"#x\">",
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

    /// What a line is follows from the note, not from what is left without code and comments. As
    /// above, the results are those of the reader.
    #[test]
    fn a_line_that_goes_on_with_its_paragraph_does_not_split_a_link() {
        for text in [
            "[a\n`b`\nc](#x)",
            "[a\n`b`\nc](b.md \"#x\")",
            "[a\n%%b%%\nc](#x)",
            "[a\n`b` - c\nd](#x)",
            "[a\n`b`# c\nd](#x)",
            "[a\n`b` ***\nc](#x)",
            "[a\n%%b%%# c\nd](#x)",
            "> [a\n> `b`\n> c](#x)",
            "[a\n* \nb](#x)",
            "- [a\n  2024. b](#x)",
            "1. [a\n   2. b](#x)",
            "- a\n\n  [b\n  2. c](#x)",
            "> - [a\n>   2. b](#x)",
            "- [a\n      - b](#x)",
            "- [a\n==\nb](#x)",
            "> [a\n==\nb](#x)",
            "%%a\n- b\n%%\n[c]: #x",
        ] {
            assert!(extract(text).tags.is_empty(), "{text}");
        }
    }

    #[test]
    fn a_line_that_ends_its_paragraph_splits_a_link() {
        for text in [
            "[a\n%%b\n\nc%%\nd](#x)",
            "`a`\n[b]: #x",
            "[a](\n`b`\n#x)",
            "- [a\n2. b](#x)",
            "1. a\n\n   [b\n2. c](#x)",
            "> [a\n2. b](#x)",
            "- [a\n  1. b](#x)",
            "1.  [a\n    # b\nc](#x)",
            "- [a\n  ==\n  b](#x)",
            "> - [a\n> 2. b](#x)",
        ] {
            assert_eq!(extract(text).tags, ["x"], "{text}");
        }
    }

    /// As above, the results are those of the reader.
    #[test]
    fn a_code_span_on_several_lines_holds_no_tag() {
        for text in [
            "run `git log\n--grep #x` now",
            "`a\r\n#x b`",
            "`a\n#x\nb`",
            "``a ` b\n #x ` c``",
            "> `a\n> #x b`",
            "> `a\n#x b`",
            "- `a\n  #x b`",
            "`a\n    #x b`",
            // The first backtick of the second line closes, so the next one opens.
            "`a\nb` c `d #x`",
            "`a %%\n#x b`",
            "a ``` #x\n    ```",
            "` #x\n12. ~~~\n`",
            "> `a\n[^1]: #x `",
            ">\t~~~\n>a #x",
            "\\`a` #x `",
        ] {
            assert!(extract(text).tags.is_empty(), "{text}");
        }
    }

    #[test]
    fn a_tag_outside_of_a_code_span_on_several_lines_is_a_tag() {
        for text in [
            "`a\n\n#x b`",
            "`a\n- #x b`",
            "`a\n[^1]: #x b`",
            "# `a\n#x b`",
            "`a\n# b\n#x `",
            "`a\n```\n```\n#x `",
            "``a\n#x b`",
            "`a\nb` #x `c`",
            "`a\nb` #x",
            "`a %%\nb` #x",
            "%%`%%a\n#x b`",
            "\\`a\n#x b`",
        ] {
            assert_eq!(extract(text).tags, ["x"], "{text}");
        }
    }

    /// As above, the results are those of the reader.
    #[test]
    fn a_code_span_in_a_row_of_a_table_holds_no_tag() {
        for text in [
            "| a | b |\n| --- | --- |\n| Ctrl+` | c |\n| d | `e #x` |",
            "| a ` | b |\n| --- | --- |\n| d | `e #x` |",
            "text `\n| a | b |\n|:-:|--:|\n| d | `e #x` |",
            "> a | b\n> --|--\n> ` | c\n> d | `e #x`",
            "- a | b\n  --|--\n  ` | c\n  d | `e #x`",
            "|a\n---\n`\n`#x`",
            "a \\| b | c\r\n-|-\r\n`|\r\n`#x`|",
            "[^1]: a | b\n    --|--\n    ` | c\n    d | `e #x`",
            // No table: the columns differ, or the second line stands elsewhere.
            "| a | b |\n| --- |\n| ` |\n| #x ` |",
            "> | a |\n| - |\n| ` |\n| #x ` |",
            "- a\n| b |\n| - |\n| ` |\n| #x ` |",
            // A cell is a text of its own, so a backtick pairs with none in the next one.
            "| Key | Use |\n| --- | --- |\n| Ctrl+` | `grep #x` |",
            "| Ctrl+` | `grep #x` |\n| --- | --- |",
            "| It`s | `#x` | c |\n| --- | --- | --- |",
            "a | b\n-|-\n\\| ` | `#x`",
            "a | b\n-|-\n`c \\| #x` | d",
            // A block of HTML ends the table.
            "| a | b |\n| - | - |\n<div title=\"a | #x\">",
            // Behind the table a paragraph starts.
            "| a |\n| - |\n\n`\n#x `",
        ] {
            assert!(extract(text).tags.is_empty(), "{text}");
        }
    }

    #[test]
    fn a_cell_of_a_table_is_a_text_of_its_own() {
        for text in [
            "| a | b |\n| --- | --- |\n| ` | #x ` |",
            "| ` | #x ` |\n| --- | --- |",
            "|a|b|\n|-|-|\n|c|#x|",
            "a | b\n-|-\n[c | d](#x)",
            "a | b\n-|-\n[[c | #x]]",
            "a | b\n-|-\nc <a title=\"d | #x\">",
            "a | b\n-|-\nhttps://x.org/(a|#x)",
            "| a | b |\n| --- | --- |\n| ` | tick #x |\n| c | ` |",
            "| ` | #x |\n| --- | --- |\n| c | ` |",
            "`\n| a | #x |\n| --- | --- |\n| c | ` |",
            "| a |\n| - |\n`\n#x `",
            "| a |\n| - |\n[b\nc](#x)",
            "| a |\n| - |\n[b]: #x",
            "| a |\n| - |\n[^1]: `\n#x `",
            "| a |\n| - |\n[^1]: ```\n#x",
            "| a |\n| - |\n2. b\n\n   #x",
            "| a |\n| - |\n===\n[b\nc](#x)",
            // The marker is text of the header, so the table stands around it.
            "- a | b\n  -|-\n[a]: #x",
            "> a | b\n-|-\n[a]: #x",
            "[a]: #x|b\n-|-",
        ] {
            assert_eq!(extract(text).tags, ["x"], "{text}");
        }
    }

    /// As above, the results are those of the reader.
    #[test]
    fn a_fence_behind_the_marker_of_a_footnote_opens_code() {
        for text in [
            "[^1]: ```\n    #x\n    ```",
            "[^1]:```js\n    #x",
            "[^1]:\t~~~\n\n    #x\n    ~~~",
            "text\n[^1]: ```\n    #x",
            "> [^1]: ```\n>     #x\n>     ```",
            "- [^1]: ```\n      #x\n      ```",
            "[^1]: - ```\n        #x",
            "- ```\n```\n```\n    #x",
            // A line that is indented by 4 in its container closes no fence.
            "- ```md\n  1. step\n\n      ```\n  #x\n  ```",
            "- a\n\n  ```\n      ```\n  #x",
            "- a\n\n   ```\n      ```\n  #x",
            "> ```md\n> - a\n>     ```\n> #x\n> ```",
            ">   ```\n>     ```\n> #x",
            "[^1]: ```md\n    - a\n        ```\n    #x\n    ```",
            "[^1]: a\n\n    ```\n        ```\n    #x",
            // The first block ends with its item, so the last line but one opens another.
            "- ```\n[^1]:        ```\n\n   ```\n   #x",
        ] {
            assert!(extract(text).tags.is_empty(), "{text}");
        }
        for text in [
            "[^1]: ```\n    a\n    ```\n    #x",
            "[^1]: ```\n    a\n#x",
            "[^1]: ``` `\n    #x",
            "> a\n[^1]: ```\n#x",
            "- ```\n     ```\n  #x",
            "- a\n\n  ```\n     ```\n  #x",
            "- a\n\n  ```\n  b\n#x",
            // Left of the item and far right of the one around it, the fence is indented code.
            "   1. a\n     ```\n#x",
            "> ```\n>    ```\n> #x",
            "[^1]: ```\n       ```\n    #x",
        ] {
            assert_eq!(extract(text).tags, ["x"], "{text}");
        }
    }

    #[test]
    fn indented_code_holds_no_tag() {
        for text in [
            "    #x",
            "\t#x",
            "text\n\n    #x\n",
            "text\r\n\r\n    #x\r\n",
            "text\n\n    a\n\n    #x",
            "text\n\n    - #x",
            "text\n\n    > #x",
            "# H\n    #x",
            "***\n    #x",
            "#\n    #x",
            "# \n    #x",
            "> ###\n>     #x",
            "text\n#\n    #x",
            "| a | b |\n| --- | --- |\n| c | d |\n    #x",
            "| a | b |\n| --- | --- |\n    #x",
            "- | a |\n  | - |\n  | b |\n      #x",
            "- a\n\n      #x\n",
            "-     #x",
            "- a\n  - b\n\n        #x",
            "1000000. a\n\n      #x",
            "[a]: b\n    #x",
            "> [a]:\n> b\n> 'c'\n>     #x",
            "[a]: b\n[c]: d\n    #x",
            "- <!-- a\n>     #x",
            "- \n\n    #x",
            "> - a\n      \n>     #x",
            "- <!-- a\n-     #x",
            ">     #x",
            "> a\n>\n>     #x",
            "> - a\n\n>     #x",
            "> a\n    \n    #x",
            "- a\n```\nb\n```\n\n    #x",
            "[^1]: a\n\n        #x",
            "  1. a\n    > #x",
            "  1. a\n    [^1]: #x",
            "> a\n      > ```\n      > #x",
            " [^1]: a\n\n        #x",
            "  [^1]: a\n\n        #x",
            "   [^1]: a\n\n        #x",
            "- a\n\n   [^1]: b\n\n          #x",
            "> [^1]: a\n>\n>         #x",
            "[^1]:         #x",
            "%%a%%\n    #x",
            "<!-- a -->\n    #x",
            "<!--\n\n#x\n\n    -->",
        ] {
            assert!(extract(text).tags.is_empty(), "{text}");
        }
    }

    #[test]
    fn an_indented_line_that_is_no_code_keeps_its_tag() {
        for text in [
            "text\n    #x",
            "> text\n    #x",
            "- a\n      #x",
            "   #x",
            "- a\n\n    #x",
            "1. a\n\n   - b\n\n        #x",
            ">\t#x",
            "> - a\n>\n>   #x",
            "[^1]: a\n\n    #x",
            "   [^1]: a\n\n    #x",
            "  [^1]: a\n\n       #x",
            "- a\n\n   [^1]: b\n\n         #x",
            "[^1]:       #x",
            "text\n\n    %% `\n\n#x `",
            "text\n\n    a\n#x",
            "[a]: b c\n    #x",
            "- [a]: b\n    #x",
        ] {
            assert_eq!(extract(text).tags, ["x"], "{text}");
        }
    }
}
