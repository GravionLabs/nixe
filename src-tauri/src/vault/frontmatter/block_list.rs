//! The lines of a block list (`- item`) changed item by item.

use serde_json::Value;
use serde_yaml_ng::Value as Yaml;

use super::{indented, is_dash_item, without_eol, yaml_lines, Line};

/// The indentation of the items; `None` when an item takes several lines.
fn item_indent<'a>(entry: &[&'a str], scanned: &[Line]) -> Option<&'a str> {
    let mut indent = None;
    for (line, info) in entry.iter().zip(scanned).skip(1) {
        if !info.content {
            continue;
        }
        let rest = line.trim_start_matches([' ', '\t']);
        let own = &line[..line.len() - rest.len()];
        if !is_dash_item(without_eol(rest)) || *indent.get_or_insert(own) != own {
            return None;
        }
    }
    indent
}

/// The line of the key, with `[]` when no item is left.
fn key_line(line: &str, info: &Line, colon: usize, no_items: bool) -> String {
    let mut out = line.to_string();
    if no_items {
        let at = info.comment.unwrap_or(without_eol(line).trim_end().len());
        out.insert_str(at.max(colon + 1), " []");
    }
    out
}

/// A block list changed item by item: lines of items that stay and comment lines are kept, other
/// items are dropped, new ones follow the last one. `None` when an item takes several lines.
pub(super) fn block_list(
    entry: &[&str],
    scanned: &[Line],
    colon: usize,
    items: &[Value],
    eol: &str,
) -> Result<Option<String>, String> {
    let Some(indent) = item_indent(entry, scanned) else {
        return Ok(None);
    };
    let mut out = key_line(entry[0], &scanned[0], colon, items.is_empty());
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

/// A block list whose items are replaced in their lines by those of `edits`, or left out for
/// `None`; the comments stay. `None` when an item takes several lines.
pub(super) fn edited_items(
    entry: &[&str],
    scanned: &[Line],
    colon: usize,
    edits: &[Option<String>],
) -> Result<Option<String>, String> {
    let Some(indent) = item_indent(entry, scanned) else {
        return Ok(None);
    };
    if scanned.iter().skip(1).filter(|l| l.content).count() != edits.len() {
        return Ok(None);
    }
    let no_items = edits.iter().all(Option::is_none);
    let mut out = key_line(entry[0], &scanned[0], colon, no_items);
    let mut edits = edits.iter();
    for (line, info) in entry.iter().zip(scanned).skip(1) {
        let edit = if info.content { edits.next() } else { None };
        let Some(edit) = edit else {
            out.push_str(line);
            continue;
        };
        let bare = without_eol(line);
        let comment = info.comment.map_or("", |at| &bare[at..]);
        let Some(new) = edit else {
            if comment.is_empty() {
                continue;
            }
            return Err(format!(
                "the item \"{}\" is to be left out, but has a comment",
                bare.trim()
            ));
        };
        // `- 1` is a number: it does not stay for the text "1".
        let old = serde_yaml_ng::from_str::<Vec<Yaml>>(bare.trim_start()).ok();
        if matches!(old.as_deref(), Some([Yaml::String(old)]) if old == new) {
            out.push_str(line);
            continue;
        }
        let written = yaml_lines(&[new])?;
        if written.len() > 1 && !comment.is_empty() {
            return Err(format!("the comment behind {new:?} cannot stay there"));
        }
        for part in written {
            out.push_str(&indented(indent, part));
            out.push_str(comment);
            out.push_str(&line[bare.len()..]);
        }
    }
    Ok(Some(out))
}
