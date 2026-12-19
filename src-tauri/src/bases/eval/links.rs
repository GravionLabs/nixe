//! Links as values of the language.

use super::super::functions;
use super::Value;
use crate::vault::resolve::Resolver;

/// What `link()` makes.
#[derive(Debug, Clone, PartialEq)]
pub struct Link {
    /// The target as written, without `[[…]]`; a URL for a web link.
    pub target: String,
    pub display: Option<String>,
    /// The file of the vault the target names.
    pub path: Option<String>,
    /// True for a web, mail or phone address.
    pub url: bool,
    /// From `file.links`, `file.embeds` or `file.backlinks`: it also equals the text of its
    /// target, which is also the text it is written as.
    pub listed: bool,
}

impl Link {
    /// The text the link shows.
    pub fn text(&self) -> &str {
        self.display.as_deref().unwrap_or(&self.target)
    }

    /// The link as a text: `[[target]]`, the bare target for a link of a `file.` field.
    pub fn written(&self) -> String {
        match &self.display {
            _ if self.listed => self.target.clone(),
            Some(display) => format!("[[{}|{display}]]", self.target),
            None => format!("[[{}]]", self.target),
        }
    }
}

/// A text that is a wikilink (`[[Note]]`), also inside a list, as the link it names, so that a
/// property can be compared with a link.
pub fn as_links(value: Value, resolver: &Resolver) -> Result<Value, String> {
    Ok(match value {
        Value::Text(s) if s.trim().starts_with("[[") && s.trim().ends_with("]]") => {
            functions::link(&[Value::Text(s)], resolver)?
        }
        Value::List(items) => Value::List(
            items
                .into_iter()
                .map(|item| as_links(item, resolver))
                .collect::<Result<_, _>>()?,
        ),
        other => other,
    })
}

/// The links of a `file.` field, from the target and the file of each; every target once.
pub fn listed_links<'a>(links: impl Iterator<Item = (&'a str, Option<&'a str>)>) -> Value {
    let mut seen = std::collections::HashSet::new();
    Value::List(
        links
            .filter(|(target, _)| seen.insert(*target))
            .map(|(target, path)| {
                Value::Link(Link {
                    target: target.to_string(),
                    display: None,
                    path: path.map(str::to_string),
                    url: false,
                    listed: true,
                })
            })
            .collect(),
    )
}

/// A link, or a list with one inside.
pub fn holds_link(value: &Value) -> bool {
    match value {
        Value::Link(_) => true,
        Value::List(items) => items.iter().any(holds_link),
        _ => false,
    }
}

/// The target of a link written as a path, a name, `[[…]]` or `![[…]]`.
pub fn bare_target(target: &str) -> &str {
    let target = target.trim();
    let target = target.strip_prefix('!').unwrap_or(target);
    target
        .strip_prefix("[[")
        .and_then(|t| t.strip_suffix("]]"))
        .map_or(target, |t| t.split('|').next().unwrap_or(t))
}
