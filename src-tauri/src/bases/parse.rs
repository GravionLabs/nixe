//! The YAML of a `.base` file (<https://obsidian.md/help/bases/syntax>). The keys `filters`,
//! `formulas`, `properties`, `summaries` and `views` are read, every other key is ignored. What is
//! read but not applied yet is kept as written, so the query can name it. Filters are kept as
//! written and compiled (`filter`) for the shown view only.

use std::collections::HashMap;

use serde_yaml_ng::{Mapping, Value};

/// A parsed `.base` file.
#[derive(Debug, Default, PartialEq)]
pub struct Base {
    /// Filters of every view, as written.
    pub filters: Option<Value>,
    /// The `formulas`, name and expression in the order of the file; `None` for an entry that is
    /// not a text.
    pub formulas: Vec<(String, Option<String>)>,
    /// The summary formulas of `summaries`, as `formulas`.
    pub summaries: Vec<(String, Option<String>)>,
    /// `displayName` of `properties`, by property id as written in the file.
    pub display_names: HashMap<String, String>,
    pub views: Vec<View>,
}

/// One entry of `views`.
#[derive(Debug, Default, PartialEq)]
pub struct View {
    /// `type`: `table`, `cards`, `list`, …
    pub kind: String,
    pub name: Option<String>,
    /// The columns, as property ids; empty when the view has no `order`.
    pub order: Vec<String>,
    /// The filters of this view, as written.
    pub filters: Option<Value>,
    /// `sort`, `groupBy`, `groupOrder` and `limit` as written; read (`arrange`) for the shown
    /// view only.
    pub sort: Option<Value>,
    pub group_by: Option<Value>,
    pub group_order: Option<Value>,
    pub limit: Option<Value>,
    /// `image`, `imageFit`, `imageAspectRatio` and `cardSize` as written; read (`cards`) for a
    /// shown `cards` view only, the first three (`kanban`) also for a shown `kanban` view.
    pub image: Option<Value>,
    pub image_fit: Option<Value>,
    pub image_aspect_ratio: Option<Value>,
    pub card_size: Option<Value>,
    /// `columnWidth` as written; read (`kanban`) for a shown `kanban` view only.
    pub column_width: Option<Value>,
    /// `markers`, `indentProperties` and `separator` as written; read (`list`) for a shown `list`
    /// view only.
    pub markers: Option<Value>,
    pub indent_properties: Option<Value>,
    pub separator: Option<Value>,
    /// `summaries` as written; read (`summary`) for a shown table view only.
    pub summaries: Option<Value>,
}

/// Reads the source of a `.base` file; the error is the message the tab shows.
pub fn parse(source: &str) -> Result<Base, String> {
    let source = source.strip_prefix('\u{feff}').unwrap_or(source);
    let value: Value = serde_yaml_ng::from_str(source).map_err(|e| format!("Invalid YAML: {e}"))?;
    let map = match value {
        // An empty file, or one with comments only.
        Value::Null => return Ok(Base::default()),
        Value::Mapping(map) => map,
        _ => return Err("Invalid base: the file must be a YAML mapping.".into()),
    };
    let views = match map.get("views") {
        None | Some(Value::Null) => Vec::new(),
        Some(Value::Sequence(items)) => items.iter().map(view).collect::<Result<_, _>>()?,
        Some(_) => return Err("Invalid base: `views` must be a list.".into()),
    };
    Ok(Base {
        filters: map.get("filters").cloned(),
        formulas: expressions(map.get("formulas"), "formulas")?,
        summaries: expressions(map.get("summaries"), "summaries")?,
        display_names: display_names(map.get("properties"))?,
        views,
    })
}

fn view(value: &Value) -> Result<View, String> {
    let Value::Mapping(map) = value else {
        return Err("Invalid base: every view must be a mapping.".into());
    };
    let Some(kind) = text(map, "type") else {
        return Err("Invalid base: every view needs a `type`.".into());
    };
    let order = match map.get("order") {
        None | Some(Value::Null) => Vec::new(),
        Some(Value::Sequence(items)) => items
            .iter()
            .map(|item| item.as_str().map(str::to_string))
            .collect::<Option<_>>()
            .ok_or("Invalid base: `order` must be a list of property names.")?,
        Some(_) => return Err("Invalid base: `order` must be a list of property names.".into()),
    };
    Ok(View {
        kind,
        name: text(map, "name"),
        order,
        filters: map.get("filters").cloned(),
        sort: map.get("sort").cloned(),
        group_by: map.get("groupBy").cloned(),
        group_order: map.get("groupOrder").cloned(),
        limit: map.get("limit").cloned(),
        image: map.get("image").cloned(),
        image_fit: map.get("imageFit").cloned(),
        image_aspect_ratio: map.get("imageAspectRatio").cloned(),
        card_size: map.get("cardSize").cloned(),
        column_width: map.get("columnWidth").cloned(),
        markers: map.get("markers").cloned(),
        indent_properties: map.get("indentProperties").cloned(),
        separator: map.get("separator").cloned(),
        summaries: map.get("summaries").cloned(),
    })
}

fn display_names(value: Option<&Value>) -> Result<HashMap<String, String>, String> {
    let map = match value {
        None | Some(Value::Null) => return Ok(HashMap::new()),
        Some(Value::Mapping(map)) => map,
        Some(_) => return Err("Invalid base: `properties` must be a mapping.".into()),
    };
    Ok(map
        .iter()
        .filter_map(|(id, config)| {
            let name = text(config.as_mapping()?, "displayName")?;
            Some((id.as_str()?.to_string(), name))
        })
        .collect())
}

/// The names and expressions of the mapping at `key`; an empty list or text holds none.
fn expressions(value: Option<&Value>, key: &str) -> Result<Vec<(String, Option<String>)>, String> {
    let map = match value {
        None | Some(Value::Null) => return Ok(Vec::new()),
        Some(Value::Sequence(items)) if items.is_empty() => return Ok(Vec::new()),
        Some(Value::String(s)) if s.trim().is_empty() => return Ok(Vec::new()),
        Some(Value::Mapping(map)) => map,
        Some(_) => return Err(format!("Invalid base: `{key}` must be a mapping.")),
    };
    Ok(map
        .iter()
        .filter_map(|(name, source)| {
            let source = match source {
                Value::String(s) => Some(s.clone()),
                // YAML reads `5` and `true` as values; they are expressions too.
                Value::Number(n) => Some(n.to_string()),
                Value::Bool(b) => Some(b.to_string()),
                Value::Null => Some(String::new()),
                _ => None,
            };
            Some((name.as_str()?.to_string(), source))
        })
        .collect())
}

fn text(map: &Mapping, key: &str) -> Option<String> {
    map.get(key).and_then(Value::as_str).map(str::to_string)
}

#[cfg(test)]
mod tests {
    use super::*;

    const FULL: &str = r#"
filters:
  and:
    - file.hasTag("book")
formulas:
  ppu: "(price / age).toFixed(2)"
properties:
  status:
    displayName: Status
  file.name:
    displayName: Note
  note.age:
    other: ignored
summaries:
  customAverage: 'values.mean().round(3)'
views:
  - type: table
    name: My table
    limit: 10
    groupBy: { property: note.age, direction: DESC }
    groupOrder: [1, null]
    filters: 'status != "done"'
    sort:
      - { property: note.age, direction: ASC }
    summaries: { formula.ppu: Average }
    order: [file.name, note.age]
    columnSize: { file.name: 200 }
  - type: cards
unknown: { nested: true }
"#;

    #[test]
    fn reads_every_key_and_ignores_unknown_ones() {
        let base = parse(FULL).unwrap();
        assert!(base.filters.is_some());
        let average = Some("values.mean().round(3)".to_string());
        assert_eq!(base.summaries, [("customAverage".to_string(), average)]);
        assert_eq!(
            base.formulas,
            [("ppu".into(), Some("(price / age).toFixed(2)".into()))]
        );
        assert_eq!(base.display_names.len(), 2);
        assert_eq!(base.display_names["status"], "Status");
        assert_eq!(base.display_names["file.name"], "Note");
        assert_eq!(base.views.len(), 2);
        let table = &base.views[0];
        assert_eq!(table.kind, "table");
        assert_eq!(table.name.as_deref(), Some("My table"));
        assert_eq!(table.order, ["file.name", "note.age"]);
        assert!(table.summaries.is_some());
        assert_eq!(table.limit, Some(Value::from(10)));
        assert!(table.sort.is_some() && table.group_by.is_some() && table.group_order.is_some());
        assert_eq!(table.filters, Some(Value::from("status != \"done\"")));
        assert_eq!(base.views[1].kind, "cards");
        assert!(base.views[1].order.is_empty() && base.views[1].summaries.is_none());
    }

    #[test]
    fn an_empty_file_and_empty_keys_hold_nothing() {
        assert_eq!(parse("").unwrap(), Base::default());
        assert_eq!(parse("# only a comment\n").unwrap(), Base::default());
        let base = parse("\u{feff}filters:\nformulas: {}\nsummaries: []\nviews:\n").unwrap();
        assert_eq!(base.filters, Some(Value::Null));
        assert!(base.formulas.is_empty() && base.summaries.is_empty());
        assert!(base.views.is_empty());
    }

    #[test]
    fn formulas_keep_their_order_and_scalars_are_expressions() {
        let base = parse("formulas: { b: 'a + 1', a: 5, c: true, d: , e: [1] }").unwrap();
        let formulas: Vec<(&str, Option<&str>)> = base
            .formulas
            .iter()
            .map(|(n, s)| (n.as_str(), s.as_deref()))
            .collect();
        assert_eq!(
            formulas,
            [
                ("b", Some("a + 1")),
                ("a", Some("5")),
                ("c", Some("true")),
                ("d", Some("")),
                ("e", None),
            ]
        );
    }

    #[test]
    fn invalid_yaml_and_wrong_shapes_are_errors() {
        let broken = parse("views: [unclosed").unwrap_err();
        assert!(broken.starts_with("Invalid YAML: "), "{broken}");
        for (source, wanted) in [
            ("- a list", "YAML mapping"),
            ("just text", "YAML mapping"),
            ("views: table", "`views` must be a list"),
            ("views: [table]", "every view must be a mapping"),
            ("views: [{ name: x }]", "needs a `type`"),
            (
                "views: [{ type: table, order: file.name }]",
                "`order` must be",
            ),
            ("views: [{ type: table, order: [1] }]", "`order` must be"),
            ("properties: [a]", "`properties` must be a mapping"),
            ("formulas: [a]", "`formulas` must be a mapping"),
            ("summaries: [a]", "`summaries` must be a mapping"),
        ] {
            let error = parse(source).unwrap_err();
            assert!(error.contains(wanted), "{source}: {error}");
        }
    }
}
