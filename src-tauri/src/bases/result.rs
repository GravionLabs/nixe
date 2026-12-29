//! What `query` and `views` answer: the types `base_query` sends to the frontend as JSON.

use serde::Serialize;
use serde_json::Value;

use super::{BaseCards, BaseCover, BaseKanban, BaseList};

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct BaseColumn {
    /// The property id as written in `order`.
    pub id: String,
    /// The header: the `displayName` of the property, else its name.
    pub label: String,
    /// The note property the column shows; `None` for a `file.` field and a formula.
    pub property: Option<String>,
}

/// A value of a row; both are `None` when there is no value.
#[derive(Debug, Clone, Default, PartialEq, Serialize)]
pub struct BaseCell {
    /// `text`, `number`, `checkbox`, `date`, `list`, `link` (`text`, `path`, `url`), `html`
    /// (its source, not cleaned), `image` (`text`, `image`: what can be loaded) or `error` (the
    /// message).
    #[serde(rename = "type")]
    pub kind: Option<String>,
    pub value: Value,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct BaseRow {
    /// Vault-relative path of the file.
    pub path: String,
    /// The file is an indexed note; the cells of any other file are read-only.
    pub note: bool,
    /// One cell per column, in their order.
    pub cells: Vec<BaseCell>,
    /// The cover image of the card; `None` in a table and without an image that can be shown.
    pub cover: Option<BaseCover>,
}

impl BaseCell {
    /// A value that could not be computed.
    pub(super) fn error(message: String) -> BaseCell {
        BaseCell {
            kind: Some("error".into()),
            value: message.into(),
        }
    }
}

/// The summary of a column over some rows.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct BaseSummary {
    /// The name of the built-in summary.
    pub name: String,
    /// Empty without a value that fits the summary.
    pub value: BaseCell,
}

/// One group of a grouped table.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct BaseGroup {
    /// The value the rows of the group share.
    pub value: BaseCell,
    /// How many of the rows belong to it; they follow those of the groups before it.
    pub rows: usize,
    /// What the property of the grouping gets when a card is moved here, as the notes of the group
    /// write it; `null` for the group without a value. Absent when no card can be moved here or
    /// from here.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub write: Option<Value>,
    /// The summaries of those rows, as `BaseResult::summaries`.
    pub summaries: Option<Vec<Option<BaseSummary>>>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct BaseGrouping {
    /// The header of the property the rows are grouped by.
    pub label: String,
    /// The note property the rows are grouped by; `None` for a `file.` field and a formula.
    pub property: Option<String>,
    /// The groups in the order they show.
    pub groups: Vec<BaseGroup>,
}

/// A view as the view switcher lists it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct BaseView {
    pub name: Option<String>,
    /// `type`: `table`, `cards`, `list`, `kanban`, …
    #[serde(rename = "type")]
    pub kind: String,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct BaseResult {
    /// The name of the shown view.
    pub view: Option<String>,
    pub columns: Vec<BaseColumn>,
    /// In the order they show: group by group when the view groups them.
    pub rows: Vec<BaseRow>,
    pub grouping: Option<BaseGrouping>,
    /// One entry per column over all rows; `None` when no column has a summary.
    pub summaries: Option<Vec<Option<BaseSummary>>>,
    /// Set for a view of type `cards`.
    pub cards: Option<BaseCards>,
    /// Set for a view of type `list`.
    pub list: Option<BaseList>,
    /// Set for a view of type `kanban`.
    pub kanban: Option<BaseKanban>,
    /// The parts of the file that are not supported yet and therefore not applied.
    pub unsupported: Vec<String>,
}
