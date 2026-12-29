//! The `list` view: its settings (`markers`, `indentProperties`, `separator`, the keys Obsidian
//! writes into a `.base` file). The items are made of the cells by the frontend.

use serde::Serialize;
use serde_yaml_ng::Value as Yaml;

use super::parse::View;

/// What stands before an item.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum ListMarker {
    #[default]
    Bullet,
    Number,
    None,
}

/// The settings of a `list` view.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BaseList {
    pub markers: ListMarker,
    /// Whether the further values are indented items of their own.
    pub indent_properties: bool,
    /// Divides the values that follow the main text, as written.
    pub separator: String,
}

/// Reads the settings of a `list` view; the error is the message the tab shows.
pub(super) fn compile(view: &View) -> Result<BaseList, String> {
    let markers = match &view.markers {
        None | Some(Yaml::Null) => ListMarker::Bullet,
        Some(value) => match value.as_str() {
            Some("" | "bullet") => ListMarker::Bullet,
            Some("number") => ListMarker::Number,
            Some("none") => ListMarker::None,
            _ => {
                return Err(
                    "Invalid base: `markers` of the view must be `bullet`, `number` or `none`."
                        .into(),
                )
            }
        },
    };
    let indent_properties = match &view.indent_properties {
        None | Some(Yaml::Null) => false,
        Some(Yaml::Bool(indent)) => *indent,
        Some(_) => {
            return Err(
                "Invalid base: `indentProperties` of the view must be `true` or `false`.".into(),
            )
        }
    };
    let separator = match &view.separator {
        None | Some(Yaml::Null) => ",".into(),
        Some(Yaml::String(separator)) => separator.clone(),
        Some(_) => return Err("Invalid base: `separator` of the view must be a text.".into()),
    };
    Ok(BaseList {
        markers,
        indent_properties,
        separator,
    })
}
