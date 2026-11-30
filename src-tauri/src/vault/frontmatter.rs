//! Changing one frontmatter property of a note (#791), used by the MCP tool `set_property`.
//! Only the lines of that property are written; every other byte of the note stays.
//!
//! The semantics are those of `editFrontmatter` in `src/app/core/markdown/frontmatter-edit.ts`:
//! the key keeps its text as written, a quoted text stays quoted, a comment behind the value
//! stays, a block list is changed item by item, and an edit that cannot be made without losing a
//! comment or changing another property is an error. The differences:
//! - A list is always written as a block list, also where a `[a, b]` list stood.
//! - A frontmatter that is one flow mapping (`{a: 1}`) or an indented one is not written again;
//!   changing it is an error where the line based edit cannot do it.
//! - A comment inside any value that is written again is an error, also inside a nested mapping.
//! - Values are strings, numbers, booleans and lists of strings only.

use serde_json::Value;
use serde_yaml_ng::{Mapping, Value as Yaml};

use super::meta::split_frontmatter;

const BOM: char = '\u{feff}';
const INDENT: &str = "  ";

/// The text of the note with the top-level property `key` holding `value`: the entry is replaced,
/// or added as the last line of the frontmatter, or the note gets a frontmatter block. Fails,
/// changing nothing, for a bad key or value, a frontmatter that is no YAML mapping, a key that
/// appears twice and an edit that would damage another part of the frontmatter.
pub fn set_property(text: &str, key: &str, value: &Value) -> Result<String, String> {
    check_key(key)?;
    check_value(value)?;
    let eol = if text.contains("\r\n") { "\r\n" } else { "\n" };
    let bare = text.strip_prefix(BOM).unwrap_or(text);
    let bom = &text[..text.len() - bare.len()];
    let wanted = serde_yaml_ng::to_value(value).map_err(|e| e.to_string())?;

    let Some((yaml, _)) = split_frontmatter(bare) else {
        let entry = new_entry(key, value)?.join(eol);
        return Ok(format!("{bom}---{eol}{entry}{eol}---{eol}{bare}"));
    };
    // The YAML starts after the opening fence line.
    let start = bom.len() + bare.find('\n').map_or(bare.len(), |i| i + 1);
    let end = start + yaml.len();

    let before = mapping(yaml)?;
    let mut found = before
        .keys()
        .filter(|k| key_text(k).as_deref() == Some(key));
    let existing = found.next().cloned();
    if found.next().is_some() {
        return Err(format!(
            "the key \"{key}\" appears twice in the frontmatter"
        ));
    }

    let lines: Vec<&str> = yaml.split_inclusive('\n').collect();
    let next = match &existing {
        None => {
            let entry = new_entry(key, value)?.join(eol);
            format!("{yaml}{entry}{eol}")
        }
        Some(old) => replaced(&lines, key, value, &before[old], eol)?,
    };

    // Whatever the lines looked like: only this property may read differently afterwards.
    let mut expected = before.clone();
    expected.insert(existing.unwrap_or_else(|| Yaml::String(key.into())), wanted);
    if mapping(&next).ok() != Some(expected) {
        return Err(damage(key));
    }
    Ok(format!("{}{next}{}", &text[..start], &text[end..]))
}

fn damage(key: &str) -> String {
    format!("\"{key}\" cannot be changed here without damaging the frontmatter")
}

fn check_key(key: &str) -> Result<(), String> {
    if key.is_empty() || key.starts_with([' ', '\t']) || key.contains([':', '\n', '\r']) {
        return Err(format!(
            "{key:?}: a key must not be empty, start with a space or contain ':' or a line break"
        ));
    }
    Ok(())
}

fn check_value(value: &Value) -> Result<(), String> {
    let ok = match value {
        Value::String(_) | Value::Number(_) | Value::Bool(_) => true,
        Value::Array(items) => items.iter().all(Value::is_string),
        Value::Null | Value::Object(_) => false,
    };
    if ok {
        Ok(())
    } else {
        Err("the value must be a string, a number, a boolean or a list of strings".into())
    }
}

/// The frontmatter as a mapping; an empty one (or only comments) has no entries.
fn mapping(yaml: &str) -> Result<Mapping, String> {
    match serde_yaml_ng::from_str::<Yaml>(yaml) {
        Ok(Yaml::Null) => Ok(Mapping::new()),
        Ok(Yaml::Mapping(map)) => Ok(map),
        Ok(_) => Err("the frontmatter is not a YAML mapping (key: value)".into()),
        Err(e) => Err(format!("the frontmatter is not valid YAML: {e}")),
    }
}

/// A key as the property is named, also for a number (`2024:`).
fn key_text(key: &Yaml) -> Option<String> {
    match key {
        Yaml::String(s) => Some(s.clone()),
        Yaml::Number(n) => Some(n.to_string()),
        Yaml::Bool(b) => Some(b.to_string()),
        _ => None,
    }
}

fn yaml_lines(value: &impl serde::Serialize) -> Result<Vec<String>, String> {
    let text = serde_yaml_ng::to_string(value).map_err(|e| e.to_string())?;
    let text = text.strip_suffix('\n').unwrap_or(&text);
    Ok(text.split('\n').map(str::to_string).collect())
}

/// The item of a block list, indented, in as many lines as it needs.
fn item_lines(item: &Value) -> Result<Vec<String>, String> {
    Ok(yaml_lines(&[item])?
        .into_iter()
        .map(|l| indented(INDENT, l))
        .collect())
}

fn indented(indent: &str, line: String) -> String {
    if line.is_empty() {
        line
    } else {
        format!("{indent}{line}")
    }
}

/// `value` as it follows `key:`: the rest of the key line, then the lines below it.
fn written(value: &Value) -> Result<Vec<String>, String> {
    match value {
        Value::Array(items) if items.is_empty() => Ok(vec![" []".into()]),
        Value::Array(items) => {
            let mut out = vec![String::new()];
            for item in items {
                out.extend(item_lines(item)?);
            }
            Ok(out)
        }
        scalar => {
            // Written below a placeholder key, which gives a long text its indentation.
            let mut out = yaml_lines(&std::collections::BTreeMap::from([("k", scalar)]))?;
            out[0] = out[0].split_off("k:".len());
            Ok(out)
        }
    }
}

/// The lines of an entry that did not exist.
fn new_entry(key: &str, value: &Value) -> Result<Vec<String>, String> {
    let mut out = written(value)?;
    let key = yaml_lines(&key)?.join(" ");
    out[0] = format!("{key}:{}", out[0]);
    Ok(out)
}

/// The byte offset of the `:` of a top-level entry of `key` on this line.
fn key_colon(line: &str, key: &str) -> Option<usize> {
    if line.starts_with([' ', '\t', '#']) {
        return None;
    }
    let quote = line.chars().next().filter(|c| matches!(c, '"' | '\''));
    // A colon ends the key when a blank or the line end follows; a quoted key may hold others.
    line.match_indices(':')
        .filter(|(i, _)| {
            line[i + 1..]
                .chars()
                .next()
                .is_none_or(|c| c.is_whitespace())
        })
        .map(|(i, _)| i)
        .find(|&i| {
            let source = line[..i].trim_end();
            quote.is_none_or(|q| source.len() > 1 && source.ends_with(q))
                && serde_yaml_ng::from_str::<Yaml>(source)
                    .ok()
                    .and_then(|k| key_text(&k))
                    .as_deref()
                    == Some(key)
        })
}

/// What a line of an entry holds.
#[derive(Default)]
struct Line {
    /// Something besides blanks and a comment.
    content: bool,
    /// Offset of the blanks in front of a comment.
    comment: Option<usize>,
    /// The line starts a block text (`|`, `>`).
    block_header: bool,
}

/// Follows quotes, flow collections and block texts over the lines of an entry, so that a `#`
/// inside a value is not taken for a comment.
#[derive(Default)]
struct Scanner {
    quote: Option<char>,
    depth: usize,
    /// Indentation of the line that started a block text; deeper lines belong to the text.
    block: Option<usize>,
}

impl Scanner {
    /// True while a quote or a flow collection is open: the next line belongs to the value.
    fn open(&self) -> bool {
        self.quote.is_some() || self.depth > 0
    }

    /// Scans `line` from the byte offset `from`.
    fn scan(&mut self, line: &str, from: usize) -> Line {
        let mut out = Line::default();
        let indent = line.len() - line.trim_start_matches([' ', '\t']).len();
        if let Some(block) = self.block {
            if line.trim().is_empty() {
                return out;
            }
            if indent > block {
                out.content = true;
                return out;
            }
            self.block = None;
        }
        // Whether a value may start here: only there quotes and brackets mean something.
        let mut at_start = true;
        let mut previous = ' ';
        let mut blanks = from;
        let mut chars = line[from..].char_indices().peekable();
        while let Some((i, c)) = chars.next() {
            let i = from + i;
            let next_is_blank = chars.peek().is_none_or(|(_, n)| n.is_whitespace());
            if let Some(quote) = self.quote {
                out.content = true;
                if quote == '"' && c == '\\' {
                    chars.next();
                } else if c == quote {
                    if quote == '\'' && chars.peek().is_some_and(|(_, n)| *n == '\'') {
                        chars.next();
                    } else {
                        self.quote = None;
                    }
                }
            } else if c.is_whitespace() {
                previous = c;
                continue;
            } else if c == '#' && (previous.is_whitespace() || i == 0) {
                out.comment = Some(blanks);
                break;
            } else {
                out.content = true;
                match c {
                    '"' | '\'' if at_start => {
                        self.quote = Some(c);
                        at_start = false;
                    }
                    '[' | '{' if at_start || self.depth > 0 => {
                        self.depth += 1;
                        at_start = true;
                    }
                    ']' | '}' if self.depth > 0 => {
                        self.depth -= 1;
                        at_start = false;
                    }
                    ',' if self.depth > 0 => at_start = true,
                    ':' | '-' | '?' if next_is_blank => at_start = true,
                    '|' | '>' if at_start && self.depth == 0 => {
                        self.block = Some(indent);
                        out.block_header = true;
                        at_start = false;
                    }
                    // An anchor or a tag stands in front of its value.
                    '&' | '!' if at_start => {
                        while chars.peek().is_some_and(|(_, n)| !n.is_whitespace()) {
                            chars.next();
                        }
                    }
                    _ => at_start = false,
                }
            }
            previous = c;
            blanks = i + c.len_utf8();
            if let Some((j, _)) = chars.peek() {
                blanks = blanks.max(from + j);
            }
        }
        out
    }
}

fn without_eol(line: &str) -> &str {
    line.trim_end_matches(['\n', '\r'])
}

fn is_dash_item(line: &str) -> bool {
    line.strip_prefix('-')
        .is_some_and(|rest| rest.is_empty() || rest.starts_with([' ', '\t']))
}

/// Whether only an anchor or a tag (or nothing) stands behind the colon of the key line.
fn no_inline_value(rest: &str) -> bool {
    rest.split_whitespace()
        .take_while(|word| !word.starts_with('#'))
        .all(|word| word.starts_with(['&', '!']))
}

/// The YAML `lines` with the entry of `key` holding `value` instead of `old`.
fn replaced(
    lines: &[&str],
    key: &str,
    value: &Value,
    old: &Yaml,
    eol: &str,
) -> Result<String, String> {
    let (at, colon) = lines
        .iter()
        .enumerate()
        .find_map(|(i, l)| key_colon(without_eol(l), key).map(|c| (i, c)))
        .ok_or_else(|| damage(key))?;
    let key_line = without_eol(lines[at]);
    let empty = no_inline_value(&key_line[colon + 1..]);

    // The lines of the entry: up to the last one that holds a part of the value.
    let mut scanner = Scanner::default();
    let mut scanned = vec![scanner.scan(key_line, colon + 1)];
    for line in &lines[at + 1..] {
        let line = without_eol(line);
        let continues = scanner.open()
            || line.trim().is_empty()
            || line.starts_with([' ', '\t', '#'])
            || (empty && is_dash_item(line));
        if !continues {
            break;
        }
        scanned.push(scanner.scan(line, 0));
    }
    let last = scanned.iter().rposition(|l| l.content).unwrap_or(0);
    scanned.truncate(last + 1);
    let entry = &lines[at..=at + last];

    let new_lines = match (value, old) {
        (Value::Array(items), Yaml::Sequence(_)) if empty && last > 0 => {
            block_list(entry, &scanned, colon, items, eol)?
        }
        _ => None,
    };
    let text = match new_lines {
        Some(text) => text,
        None => {
            // A comment behind the value stays; one inside what is written again would be lost.
            let comments = scanned.iter().filter(|l| l.comment.is_some()).count();
            let tail = scanned[last]
                .comment
                .filter(|_| !scanned.iter().any(|l| l.block_header));
            if comments > usize::from(tail.is_some()) {
                return Err(format!(
                    "\"{key}\" has a comment inside its value and cannot be changed here"
                ));
            }
            let mut out = written(value)?;
            // A quoted text stays quoted.
            if let (Value::String(s), Some(quote)) =
                (value, key_line[colon + 1..].trim_start().chars().next())
            {
                if quote == '"' || quote == '\'' {
                    out = vec![format!(" {}", quoted(s, quote)?)];
                }
            }
            if let Some(from) = tail {
                out[0].push_str(&without_eol(entry[last])[from..]);
            }
            out[0] = format!("{}:{}", key_line[..colon].trim_end(), out[0]);
            format!("{}{eol}", out.join(eol))
        }
    };
    Ok(format!(
        "{}{text}{}",
        lines[..at].concat(),
        lines[at + last + 1..].concat()
    ))
}

fn quoted(s: &str, quote: char) -> Result<String, String> {
    if quote == '\'' && !s.chars().any(char::is_control) {
        Ok(format!("'{}'", s.replace('\'', "''")))
    } else {
        // A JSON string is a double quoted YAML string.
        serde_json::to_string(s).map_err(|e| e.to_string())
    }
}

/// A block list changed item by item: lines of items that stay and comment lines are kept, other
/// items are dropped, new ones follow the last one. `None` when an item takes several lines.
fn block_list(
    entry: &[&str],
    scanned: &[Line],
    colon: usize,
    items: &[Value],
    eol: &str,
) -> Result<Option<String>, String> {
    let mut indent = None;
    for (line, info) in entry.iter().zip(scanned).skip(1) {
        if !info.content {
            continue;
        }
        let rest = line.trim_start_matches([' ', '\t']);
        let own = &line[..line.len() - rest.len()];
        if !is_dash_item(without_eol(rest)) || *indent.get_or_insert(own) != own {
            return Ok(None);
        }
    }
    let Some(indent) = indent else {
        return Ok(None);
    };
    let mut head = entry[0].to_string();
    if items.is_empty() {
        let key_line = without_eol(entry[0]);
        let at = scanned[0].comment.unwrap_or(key_line.trim_end().len());
        head.insert_str(at.max(colon + 1), " []");
    }
    let mut out = head;
    let mut next = 0;
    for (line, info) in entry.iter().zip(scanned).skip(1) {
        if !info.content {
            out.push_str(line);
            continue;
        }
        // `- 1` is a number: it does not stay for the text "1".
        let item = serde_yaml_ng::from_str::<Vec<Yaml>>(line.trim_start()).ok();
        if let (Some([Yaml::String(old)]), Some(Value::String(new))) =
            (item.as_deref(), items.get(next))
        {
            if old == new {
                out.push_str(line);
                next += 1;
            }
        }
    }
    if !out.ends_with('\n') {
        out.push_str(eol);
    }
    for item in &items[next..] {
        for line in yaml_lines(&[item])? {
            out.push_str(&indented(indent, line));
            out.push_str(eol);
        }
    }
    Ok(Some(out))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn set(text: &str, key: &str, value: Value) -> String {
        let out = set_property(text, key, &value).unwrap();
        // Setting the same value again changes nothing.
        assert_eq!(set_property(&out, key, &value).unwrap(), out);
        out
    }

    #[test]
    fn replaces_a_scalar_and_keeps_the_rest() {
        let note = "---\n# head\nb: 'x'  \nstatus: open # why\n\n# next\na: \"y\"\n---\n# Body\nstatus: open\n";
        assert_eq!(
            set(note, "status", json!("done")),
            note.replacen("status: open # why", "status: done # why", 1)
        );
    }

    #[test]
    fn writes_every_value_type() {
        let note = "---\nk: old\nz: 1\n---\n";
        for (value, written) in [
            (json!("a: b"), "k: 'a: b'"),
            (json!("true"), "k: 'true'"),
            (json!("42"), "k: '42'"),
            (json!(""), "k: ''"),
            (json!(42), "k: 42"),
            (json!(1.5), "k: 1.5"),
            (json!(false), "k: false"),
            (json!(["a", "b #c"]), "k:\n  - a\n  - 'b #c'"),
            (json!([]), "k: []"),
            (json!("one\ntwo"), "k: |-\n  one\n  two"),
        ] {
            assert_eq!(
                set(note, "k", value),
                format!("---\n{written}\nz: 1\n---\n")
            );
        }
        let long = "word ".repeat(60);
        assert!(set(note, "k", json!(long.trim())).contains(long.trim()));
    }

    #[test]
    fn replaces_a_block_list_with_its_continuation_lines() {
        for list in ["tags:\n  - a\n  - b\n", "tags:\n- a\n- b\n"] {
            let note = format!("---\n{list}# keep\nz: 1\n---\nbody\n");
            assert_eq!(
                set(&note, "tags", json!("none")),
                "---\ntags: none\n# keep\nz: 1\n---\nbody\n"
            );
        }
        assert_eq!(
            set("---\ntags: [a, b] # t\n---\n", "tags", json!(["c"])),
            "---\ntags: # t\n  - c\n---\n"
        );
        assert_eq!(
            set("---\nm:\n  a: 1\n  b: 2\n\nz: 1\n---\n", "m", json!(true)),
            "---\nm: true\n\nz: 1\n---\n"
        );
    }

    #[test]
    fn changes_a_block_list_item_by_item() {
        let note = "---\ntags: # all\n- a # first\n# between\n- b\nz: 1\n---\n";
        assert_eq!(
            set(note, "tags", json!(["a", "c"])),
            "---\ntags: # all\n- a # first\n# between\n- c\nz: 1\n---\n"
        );
        assert_eq!(
            set(note, "tags", json!([])),
            "---\ntags: [] # all\n# between\nz: 1\n---\n"
        );
    }

    #[test]
    fn an_item_of_another_type_is_written_again() {
        assert_eq!(
            set("---\nk:\n  - 1\n  - b\n---\n", "k", json!(["1", "b"])),
            "---\nk:\n  - '1'\n  - b\n---\n"
        );
    }

    #[test]
    fn replaces_multi_line_texts_whole() {
        for old in [
            "t: |\n  # not a comment\n\n  more\n  # last\n",
            "t: \"one\nz: not a key\n # end\"\n",
            "t: one\n  two\n",
            "t: [a,\nb]\n",
        ] {
            let note = format!("---\n{old}z: 1\n---\n");
            let value = if old.contains('"') { "\"n\"" } else { "n" };
            assert_eq!(
                set(&note, "t", json!("n")),
                format!("---\nt: {value}\nz: 1\n---\n"),
                "{old}"
            );
        }
    }

    #[test]
    fn keeps_the_key_and_the_quoting_as_written() {
        assert_eq!(
            set("---\n\"a b\": 'x' # c\n---\n", "a b", json!("it's")),
            "---\n\"a b\": 'it''s' # c\n---\n"
        );
        assert_eq!(
            set("---\n2024: \"x\"\n---\n", "2024", json!("y")),
            "---\n2024: \"y\"\n---\n"
        );
        assert_eq!(
            set("---\nk: # c\nz: 1\n---\n", "k", json!(1)),
            "---\nk: 1 # c\nz: 1\n---\n"
        );
    }

    #[test]
    fn adds_a_new_key_as_the_last_line() {
        assert_eq!(
            set("---\na: 1\n# end\n---\nbody", "status", json!("done")),
            "---\na: 1\n# end\nstatus: done\n---\nbody"
        );
        assert_eq!(set("---\n---\n", "k", json!(1)), "---\nk: 1\n---\n");
        assert_eq!(
            set("---\na: 1\n...\n", "2024", json!(true)),
            "---\na: 1\n'2024': true\n...\n"
        );
    }

    #[test]
    fn adds_frontmatter_to_a_note_without_it() {
        assert_eq!(
            set("# Title\n", "status", json!("done")),
            "---\nstatus: done\n---\n# Title\n"
        );
        assert_eq!(set("", "k", json!(["a"])), "---\nk:\n  - a\n---\n");
        assert_eq!(
            set("\u{feff}text", "k", json!(1)),
            "\u{feff}---\nk: 1\n---\ntext"
        );
        assert_eq!(
            set("\u{feff}---\nk: 1\n---\n", "k", json!(2)),
            "\u{feff}---\nk: 2\n---\n"
        );
    }

    #[test]
    fn a_crlf_note_keeps_crlf() {
        let note = "---\r\na: 1\r\ntags:\r\n  - x\r\n---\r\nbody\r\n";
        assert_eq!(
            set(note, "a", json!("two\nlines")),
            note.replace("a: 1", "a: |-\r\n  two\r\n  lines")
        );
        assert_eq!(
            set(note, "tags", json!(["x", "y"])),
            note.replace("  - x\r\n", "  - x\r\n  - y\r\n")
        );
        assert_eq!(
            set(note, "new", json!(1)),
            note.replace("  - x\r\n", "  - x\r\nnew: 1\r\n")
        );
        assert_eq!(
            set("body\r\n", "k", json!(1)),
            "---\r\nk: 1\r\n---\r\nbody\r\n"
        );
    }

    fn refused(text: &str, key: &str, value: Value) -> String {
        set_property(text, key, &value).unwrap_err()
    }

    #[test]
    fn invalid_frontmatter_and_a_duplicate_key_are_errors() {
        for (note, part) in [
            ("---\na: [\n---\n", "not valid YAML"),
            ("---\n- a\n---\n", "not a YAML mapping"),
            ("---\njust text\n---\n", "not a YAML mapping"),
            ("---\na: 1\na: 2\n---\n", "duplicate"),
            ("---\n1: x\n\"1\": y\n---\n", "twice"),
        ] {
            let key = if note.contains("1:") { "1" } else { "a" };
            let err = refused(note, key, json!("v"));
            assert!(err.contains(part), "{note}: {err}");
        }
    }

    #[test]
    fn an_edit_that_would_lose_or_damage_something_is_an_error() {
        for (note, key) in [
            ("---\nk: # c\n  v\n---\n", "k"),
            ("---\nk: | # c\n  v\n---\n", "k"),
            ("---\nk: [a, # c\n  b]\n---\n", "k"),
            ("---\nk:\n  a: 1 # c\n  b: 2\n---\n", "k"),
            ("---\n{k: 1, z: 2}\n---\n", "k"),
            ("---\n{z: 2}\n---\n", "k"),
            ("---\nk: &x 1\nz: *x\n---\n", "k"),
        ] {
            assert!(set_property(note, key, &json!("v")).is_err(), "{note}");
        }
    }

    #[test]
    fn bad_keys_and_values_are_errors() {
        for key in ["", " a", "a:b", "a\nb", "a\r"] {
            assert!(refused("x", key, json!(1)).contains("key"), "{key:?}");
        }
        for value in [json!(null), json!({"a": 1}), json!([1]), json!([["a"]])] {
            assert!(refused("x", "k", value).contains("value"));
        }
    }
}
