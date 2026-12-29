//! Renames a tag in every note of the vault as one operation (#2108): in the body wherever the
//! index sees a tag, and in the frontmatter properties `tags` and `tag`. Tags nested below the old
//! name follow, and upper and lower case do not matter for finding.
//!
//! `retag` is pure: text in, new text out. `rename_tag` computes every note first and then writes;
//! a note it cannot read, change or write is named in the result and the others go on.

use std::collections::HashSet;
use std::fs;
use std::path::Path;

use serde::Serialize;
use serde_json::Value;

use super::frontmatter::{edit_items, set_property};
use super::meta::tags::{body_tags, is_tag_key, tag_name};
use super::meta::{extract, split_frontmatter, Property};
use super::ops::{commit_around_done, Done};
use super::resolve::is_markdown_path;
use super::walk_vault;
use crate::git::Identity;
use crate::index::tags::fold_case;
use crate::write::{self, Again, Rewritten};

/// The kind of the operation, as for the tags of link notes.
const KIND: &str = "tags";

/// A note the rename left as it is.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Skipped {
    /// Vault-relative.
    pub path: String,
    pub reason: String,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
pub struct Renamed {
    /// The number of changed notes.
    pub notes: usize,
    /// Their vault-relative paths.
    pub paths: Vec<String>,
    pub skipped: Vec<Skipped>,
}

/// A checked pair of an old and a new name.
struct Renaming {
    /// The old name, case-folded.
    from: String,
    to: String,
    /// The new name, case-folded, when it lies below the old one.
    below: Option<String>,
}

impl Renaming {
    /// Both names without a leading `#`; an error when the new one is no tag. The old one may be
    /// what only the frontmatter can hold, such as `2024` or a tag with a blank.
    fn new(from: &str, to: &str) -> Result<Self, String> {
        let from = fold_case(from.trim().trim_start_matches('#'));
        if from.is_empty() {
            return Err("the tag to rename has no name".into());
        }
        let to = tag_name(to)?.to_string();
        let below = branch(&to, &from).is_some_and(|end| end < to.len());
        Ok(Self {
            below: below.then(|| fold_case(&to)),
            from,
            to,
        })
    }

    /// The length of the start of `tag` that the new name replaces; `None` when the tag stays. A
    /// tag that is already at or below a new name below the old one stays, so that a second run
    /// changes nothing.
    fn replaces(&self, tag: &str) -> Option<usize> {
        if (self.below.as_ref()).is_some_and(|to| branch(tag, to).is_some()) {
            return None;
        }
        branch(tag, &self.from).filter(|&end| tag[..end] != self.to)
    }
}

/// The length of the start of `tag` that is `name` (case-folded), when `tag` is `name` or nested
/// below it. Folding can change the length of a text, so whole levels are compared.
fn branch(tag: &str, name: &str) -> Option<usize> {
    let levels = name.matches('/').count();
    let end = tag
        .match_indices('/')
        .nth(levels)
        .map_or(tag.len(), |(at, _)| at);
    (fold_case(&tag[..end]) == name).then_some(end)
}

/// `text` with the tag renamed, `None` when nothing changes. An error when the frontmatter cannot
/// be changed without damage.
fn retag(text: &str, renaming: &Renaming) -> Result<Option<String>, String> {
    let meta = extract(text);
    if !meta.warnings.is_empty() {
        // The index sees no tag in it, but one may be meant: no half rename.
        let yaml = split_frontmatter(text.strip_prefix('\u{feff}').unwrap_or(text))
            .map_or("", |(yaml, _)| yaml);
        if fold_case(yaml).contains(&renaming.from) {
            return Err("the frontmatter is not valid YAML and names the tag".into());
        }
    }
    if !meta.tags.iter().any(|t| renaming.replaces(t).is_some()) {
        return Ok(None);
    }
    let text = retag_frontmatter(text, &meta.properties, renaming)?;
    Ok(Some(retag_body(&text, renaming)))
}

fn retag_body(text: &str, renaming: &Renaming) -> String {
    let mut out = String::with_capacity(text.len());
    let mut copied = 0;
    for tag in body_tags(text) {
        let Some(mut left) = renaming.replaces(&tag.name) else {
            continue;
        };
        // A comment inside the old name stays, behind the new one.
        let mut new_name = renaming.to.as_str();
        for place in tag.places {
            let len = left.min(place.len());
            if len == 0 {
                break;
            }
            out.push_str(&text[copied..place.start]);
            out.push_str(std::mem::take(&mut new_name));
            copied = place.start + len;
            left -= len;
        }
    }
    out.push_str(&text[copied..]);
    out
}

/// Changes the properties that hold tags when one of them holds the old name; then no tag is
/// listed twice in them.
fn retag_frontmatter(
    text: &str,
    properties: &[Property],
    renaming: &Renaming,
) -> Result<String, String> {
    let mut text = text.to_string();
    let tags: Vec<&Property> = properties.iter().filter(|p| is_tag_key(&p.key)).collect();
    let affected = |p: &&Property| match &p.value {
        Value::Array(items) => items
            .iter()
            .any(|i| renamed_item(&item_text(i), renaming).is_some()),
        Value::String(s) => words(s).any(|w| renamed_item(w, renaming).is_some()),
        _ => false,
    };
    if !tags.iter().any(affected) {
        return Ok(text);
    }
    let mut seen = HashSet::new();
    for property in tags {
        let key = &property.key;
        match &property.value {
            Value::Array(items) => {
                if let Some(items) = retag_list(items, renaming, &mut seen)? {
                    text = edit_items(&text, key, &items)?;
                }
            }
            Value::String(s) => {
                if let Some(next) = retag_words(s, renaming, &mut seen) {
                    text = set_property(&text, key, &Value::String(next))?;
                }
            }
            _ => {}
        }
    }
    Ok(text)
}

/// The name in an item of the frontmatter, as the index reads it.
fn item_name(item: &str) -> &str {
    item.trim().trim_start_matches('#')
}

/// `item` with the new name; a `#` and blanks around it stay.
fn renamed_item(item: &str, renaming: &Renaming) -> Option<String> {
    let name = item_name(item);
    let end = renaming.replaces(name)?;
    let start = item.trim_end().len() - name.len();
    Some(format!(
        "{}{}{}",
        &item[..start],
        renaming.to,
        &item[start + end..]
    ))
}

/// Whether `item` is the first with its name; an item without a name always is.
fn is_first(item: &str, seen: &mut HashSet<String>) -> bool {
    let name = item_name(item);
    name.is_empty() || seen.insert(fold_case(name))
}

/// A scalar item of a list as text: `2024` is the tag of that name.
fn item_text(item: &Value) -> String {
    match item {
        Value::String(s) => s.clone(),
        Value::Null => String::new(),
        other => other.to_string(),
    }
}

/// Each item of a list with the new name, `None` for a repeated or an empty one; no list when all
/// stay.
fn retag_list(
    items: &[Value],
    renaming: &Renaming,
    seen: &mut HashSet<String>,
) -> Result<Option<Vec<Option<String>>>, String> {
    let mut changed = false;
    let mut out = Vec::new();
    for item in items {
        let mut text = item_text(item);
        if let Some(renamed) = renamed_item(&text, renaming) {
            text = renamed;
            changed = true;
        }
        let first = is_first(&text, seen);
        changed |= !first;
        out.push((first && !item.is_null()).then_some(text));
    }
    if changed && items.iter().any(|i| i.is_array() || i.is_object()) {
        return Err("the tags of the frontmatter hold a nested list or mapping".into());
    }
    Ok(changed.then_some(out))
}

/// The tags of a text value: the index splits it at commas and blanks.
fn words(text: &str) -> impl Iterator<Item = &str> {
    text.split(|c: char| c == ',' || c.is_whitespace())
        .filter(|w| !w.is_empty())
}

/// A text value with the new name and without repeated tags, each dropped with the separator in
/// front of it; `None` when it stays.
fn retag_words(text: &str, renaming: &Renaming, seen: &mut HashSet<String>) -> Option<String> {
    let mut out = String::with_capacity(text.len());
    let mut changed = false;
    let mut at = 0;
    for word in words(text) {
        let start = word.as_ptr() as usize - text.as_ptr() as usize;
        let separator = &text[at..start];
        at = start + word.len();
        let renamed = renamed_item(word, renaming);
        changed |= renamed.is_some();
        let word = renamed.as_deref().unwrap_or(word);
        if is_first(word, seen) {
            out.push_str(separator);
            out.push_str(word);
        } else {
            changed = true;
        }
    }
    out.push_str(&text[at..]);
    changed.then_some(out)
}

/// A note that was read, with the text it is to get.
struct Planned {
    path: String,
    read: String,
    content: String,
}

/// The Markdown notes outside of hidden folders; the walk leaves out ignored files.
fn notes(root: &Path) -> impl Iterator<Item = String> {
    let hidden = |path: &str| {
        let folders = path.rsplit_once('/').map_or("", |(folders, _)| folders);
        folders.split('/').any(|name| name.starts_with('.'))
    };
    walk_vault(root)
        .into_iter()
        .map(|file| file.path)
        .filter(move |path| is_markdown_path(path) && !hidden(path))
}

fn plan(root: &Path, renaming: &Renaming) -> (Vec<Planned>, Vec<Skipped>) {
    let (mut planned, mut skipped) = (Vec::new(), Vec::new());
    for path in notes(root) {
        let changed = fs::read_to_string(root.join(&path))
            .map_err(|e| format!("cannot be read as text: {e}"))
            .and_then(|read| Ok(retag(&read, renaming)?.map(|content| (read, content))));
        match changed {
            Ok(Some((read, content))) => planned.push(Planned {
                path,
                read,
                content,
            }),
            Ok(None) => {}
            Err(reason) => skipped.push(Skipped { path, reason }),
        }
    }
    (planned, skipped)
}

/// Writes the notes of `plan`. A note that was saved meanwhile is computed again from its new text.
fn write_planned(
    root: &Path,
    renaming: &Renaming,
    planned: Vec<Planned>,
    mut skipped: Vec<Skipped>,
) -> Renamed {
    let mut paths = Vec::new();
    for note in planned {
        let mut reason = "changed meanwhile".to_string();
        let again = |now: &str| match retag(now, renaming) {
            Ok(Some(content)) => Again::Write(content),
            Ok(None) => Again::Keep,
            Err(e) => {
                reason = e;
                Again::Skip
            }
        };
        let abs = root.join(&note.path);
        match write::rewrite_text_file(root, &abs, Some(&note.read), &note.content, again) {
            Ok(Rewritten::Written) => paths.push(note.path),
            Ok(Rewritten::Kept) => {}
            Ok(Rewritten::Skipped) => skipped.push(Skipped {
                path: note.path,
                reason,
            }),
            Err(reason) => skipped.push(Skipped {
                path: note.path,
                reason,
            }),
        }
    }
    skipped.sort_by(|a, b| a.path.cmp(&b.path));
    Renamed {
        notes: paths.len(),
        paths,
        skipped,
    }
}

/// Renames the tag `from` to `to` in every note, under Git between a checkpoint and one commit.
/// Refused, with nothing written, when `to` is no tag. The same name as before changes nothing.
pub fn rename_tag(
    root: &Path,
    from: &str,
    to: &str,
    fallback: Option<&Identity>,
) -> Result<Done<Renamed>, String> {
    let renaming = Renaming::new(from, to)?;
    let from = from.trim().trim_start_matches('#');
    if from == renaming.to {
        return Ok(Done {
            value: Renamed::default(),
            operation: None,
        });
    }
    // A name of the frontmatter may hold a line break, which would end the first line.
    let from = from.split_whitespace().collect::<Vec<_>>().join(" ");
    commit_around_done(
        root,
        "tag rename",
        fallback,
        || {
            let (planned, skipped) = plan(root, &renaming);
            Ok(write_planned(root, &renaming, planned, skipped))
        },
        |renamed| {
            let notes = match renamed.notes {
                1 => "1 note".to_string(),
                n => format!("{n} notes"),
            };
            (KIND, format!("{KIND}: {from} -> {}, {notes}", renaming.to))
        },
    )
}

#[cfg(test)]
mod comment_tests;
#[cfg(test)]
mod tests;
