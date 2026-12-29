//! The `file.` fields and functions of the note of a context.

use std::borrow::Cow;

use super::super::date::Date;
use super::super::expr::{Field, Function};
use super::links::{bare_target, listed_links, Link};
use super::{Context, Value};
use crate::vault::resolve::parse_target;

impl Context<'_> {
    pub fn field(&self, field: Field) -> Value {
        let note = self.note;
        let path = note.path.as_str();
        let (folder, name) = path.rsplit_once('/').unwrap_or(("", path));
        let ext = name.rsplit_once('.').map_or("", |(_, ext)| ext);
        let text = |s: &str| Value::Text(s.to_string());
        let list = |items: Vec<&str>| {
            let mut seen = std::collections::HashSet::new();
            Value::List(
                items
                    .into_iter()
                    .filter(|s| seen.insert(*s))
                    .map(text)
                    .collect(),
            )
        };
        // A link of a note to one of its own headings is none to a file.
        let links = |embeds: bool| {
            listed_links(
                note.links
                    .iter()
                    .filter(|l| l.embed == embeds && !l.target.is_empty())
                    .map(|l| match l.resolved.as_deref() {
                        Some(path) => (path, Some(path)),
                        None => (l.target.as_str(), None),
                    }),
            )
        };
        match field {
            Field::Name => text(name),
            Field::Basename => text(&note.title),
            Field::Path => text(path),
            Field::Folder => text(folder),
            Field::Ext => text(ext),
            Field::Size => Value::Number(note.size as f64),
            Field::Ctime => time_of(note.ctime_ns),
            Field::Mtime => time_of(note.mtime_ns),
            Field::Tags => list(note.tags.iter().map(String::as_str).collect()),
            Field::Links => links(false),
            Field::Embeds => links(true),
            Field::Backlinks => listed_links(
                note.backlinks
                    .iter()
                    .map(|p| (p.as_str(), Some(p.as_str()))),
            ),
            Field::Properties => Value::Object(
                note.properties
                    .iter()
                    .map(|p| (p.key.clone(), Value::from_json(&p.value)))
                    .collect(),
            ),
        }
    }

    /// How many tags, links or properties of the note `call` looks through.
    pub(super) fn searched(&self, function: Function, args: &[Value]) -> usize {
        let entries = match function {
            Function::HasTag => self.note.tags.len(),
            Function::InFolder => 0,
            Function::HasLink => self.note.links.len(),
            Function::HasProperty => self.note.properties.len(),
        };
        let values = args.iter().map(|arg| match arg {
            Value::List(items) => items.len(),
            _ => 1,
        });
        entries.saturating_mul(values.sum())
    }

    pub(super) fn call(&self, function: Function, args: &[Value]) -> bool {
        // The parser checked the number of arguments; a list counts as its items.
        let mut values = args.iter().flat_map(|arg| match arg {
            Value::List(items) => items.as_slice(),
            other => std::slice::from_ref(other),
        });
        values.any(|value| match (function, value) {
            // The file of a link is known: its name is not resolved again.
            (
                Function::HasLink,
                Value::Link(Link {
                    path: Some(path), ..
                }),
            ) => self.links_to(path),
            _ => name_of(value).is_some_and(|arg| match function {
                Function::HasTag => self.has_tag(&arg),
                Function::InFolder => self.in_folder(&arg),
                Function::HasLink => self.has_link(&arg),
                Function::HasProperty => self.property(&arg).is_some(),
            }),
        })
    }

    /// A link or embed to the file at `path`.
    fn links_to(&self, path: &str) -> bool {
        self.note
            .links
            .iter()
            .any(|l| !l.target.is_empty() && l.resolved.as_deref() == Some(path))
    }

    /// The tag itself or one nested below it, ignoring case and a leading `#`.
    fn has_tag(&self, tag: &str) -> bool {
        let wanted = tag
            .trim_start_matches('#')
            .trim_end_matches('/')
            .to_lowercase();
        !wanted.is_empty()
            && self.note.tags.iter().any(|t| {
                t.to_lowercase()
                    .strip_prefix(&wanted)
                    .is_some_and(|rest| rest.is_empty() || rest.starts_with('/'))
            })
    }

    /// In the folder or below it; every note is in the root (`""` or `/`).
    fn in_folder(&self, folder: &str) -> bool {
        let folder = folder.trim_matches('/');
        let folder = folder.strip_prefix("./").unwrap_or(folder);
        folder.is_empty()
            || self
                .note
                .path
                .strip_prefix(folder)
                .is_some_and(|rest| rest.starts_with('/'))
    }

    /// A link or embed to the file `target` names (a path, a name or `[[…]]`). A target that is no
    /// file of the vault matches links written the same way, ignoring case.
    fn has_link(&self, target: &str) -> bool {
        let target = bare_target(target);
        let name = parse_target(target).note;
        if name.is_empty() {
            return false;
        }
        match self.resolver.resolve(target) {
            Some(path) => self.links_to(&path),
            None => {
                let name = name.to_lowercase();
                self.note
                    .links
                    .iter()
                    .any(|l| parse_target(&l.target).note.to_lowercase() == name)
            }
        }
    }
}

/// A file time in nanoseconds as a date.
fn time_of(nanos: i64) -> Value {
    Date::at(nanos.div_euclid(1_000_000)).map_or(Value::Null, Value::Date)
}

/// The text a file function takes from an argument: a text, the target of a link, or a date as it
/// is written (the name of a daily note).
fn name_of(value: &Value) -> Option<Cow<'_, str>> {
    match value {
        Value::Text(s) => Some(s.into()),
        Value::Link(link) => Some(link.target.as_str().into()),
        Value::Date(date) => date.text().map(Cow::Owned),
        _ => None,
    }
}
