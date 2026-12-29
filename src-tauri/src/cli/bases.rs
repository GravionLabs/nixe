//! `nixe bases` and `nixe base <file>`: the bases of a vault and the rows of one view
//! (`docs/cli.md`). The answer comes from `index::base_answer`; this only reads the arguments and
//! prints.

use std::io::Write;
use std::path::Path;

use rusqlite::Connection;

use super::{emit, one_root, CliError, Parsed};
use crate::bases::BaseResult;
use crate::index::base_answer::{self, cell_text, one_line, view_label, ListedBase};
use crate::index::{self, scan};
use crate::moment::{Locale, Now};

/// Runs `bases` or `base`.
pub(super) fn run(
    command: &str,
    p: &Parsed,
    cwd: &Path,
    app_data: &Path,
    out: &mut dyn Write,
) -> Result<(), CliError> {
    let file = match (command, p.positional.as_slice()) {
        ("bases", []) => None,
        ("base", [file]) => Some(file),
        _ => {
            return Err(CliError::Usage(format!(
                "wrong number of arguments for `{command}`"
            )))
        }
    };
    let root = one_root(command, p, cwd, app_data)?;
    let conn = open(app_data, &root)?;
    let Some(file) = file else {
        let bases = base_answer::list(&conn, &root).map_err(CliError::Failed)?;
        return emit(out, p.json, &bases, list_line);
    };
    let now = Now {
        millis: chrono::Utc::now().timestamp_millis(),
        locale: Locale::of_vault(&root),
    };
    let (path, result) = base_answer::answer(&conn, &root, file, p.view.as_deref(), now)
        .map_err(CliError::Failed)?;
    if let Some(warning) = warning(&result.unsupported) {
        eprintln!("nixe: warning: {warning}");
    }
    let text = if p.json {
        let answer = base_answer::plain_answer(path, result);
        let mut json =
            serde_json::to_string_pretty(&answer).map_err(|e| CliError::Failed(e.to_string()))?;
        json.push('\n');
        json
    } else {
        table(&result)
    };
    out.write_all(text.as_bytes())
        .map_err(|e| CliError::Failed(e.to_string()))
}

/// The index of the vault, up to date with its files.
fn open(app_data: &Path, root: &Path) -> Result<Connection, CliError> {
    let mut conn = index::open(&index::index_path(app_data, root))?;
    scan(&mut conn, root, |_| {})?;
    Ok(conn)
}

/// `path  Name (type), …`; the path alone without a view, the message of a broken base.
fn list_line(base: &ListedBase) -> String {
    let views = base
        .views
        .iter()
        .enumerate()
        .map(|(i, v)| format!("{} ({})", view_label(v.name.as_deref(), i), v.kind))
        .collect::<Vec<_>>()
        .join(", ");
    let detail = match &base.error {
        Some(error) => format!("Error: {error}"),
        None => views,
    };
    let line = if detail.is_empty() {
        one_line(&base.path)
    } else {
        one_line(&format!("{}  {detail}", base.path))
    };
    line + "\n"
}

/// The labels and one line per row, the cells separated by a tab; a line before the rows of each
/// group.
fn table(result: &BaseResult) -> String {
    let labels: Vec<String> = result.columns.iter().map(|c| one_line(&c.label)).collect();
    let mut text = labels.join("\t") + "\n";
    let mut rows = result.rows.iter().map(|row| {
        row.cells
            .iter()
            .map(cell_text)
            .collect::<Vec<_>>()
            .join("\t")
            + "\n"
    });
    if let Some(grouping) = &result.grouping {
        let label = one_line(&grouping.label);
        for group in &grouping.groups {
            let value = match group.value.value.is_null() {
                true => "No value".to_string(),
                false => cell_text(&group.value),
            };
            text.push_str(&format!("{label}: {value} ({})\n", group.rows));
            text.extend(rows.by_ref().take(group.rows));
        }
    }
    text.extend(rows);
    text
}

/// What names the parts of the base that are not applied; `None` when all are.
fn warning(unsupported: &[String]) -> Option<String> {
    (!unsupported.is_empty()).then(|| {
        one_line(&format!(
            "Not supported yet, so not applied: {}",
            unsupported.join(", ")
        ))
    })
}

#[cfg(test)]
mod tests {
    use serde_json::{json, Value};

    use super::*;
    use crate::bases::{BaseCell, BaseColumn, BaseGroup, BaseGrouping, BaseRow, BaseView};

    fn text(value: &str) -> BaseCell {
        BaseCell {
            kind: Some("text".into()),
            value: value.into(),
        }
    }

    fn result(rows: &[[&str; 2]], grouping: Option<BaseGrouping>) -> BaseResult {
        let column = |id: &str, label: &str| BaseColumn {
            id: id.into(),
            label: label.into(),
            property: None,
        };
        BaseResult {
            view: None,
            columns: vec![column("file.name", "Name"), column("x", "A\tlabel")],
            rows: rows
                .iter()
                .map(|cells| BaseRow {
                    path: format!("{}.md", cells[0]),
                    note: true,
                    cells: cells.iter().map(|c| text(c)).collect(),
                    cover: None,
                })
                .collect(),
            grouping,
            summaries: None,
            cards: None,
            list: None,
            kanban: None,
            unsupported: Vec::new(),
        }
    }

    #[test]
    fn a_list_line_names_the_views_or_the_error() {
        let view = |name: Option<&str>, kind: &str| BaseView {
            name: name.map(str::to_string),
            kind: kind.into(),
        };
        let line = |views, error: Option<&str>| {
            list_line(&ListedBase {
                path: "N.base".into(),
                views,
                error: error.map(str::to_string),
            })
        };
        assert_eq!(
            line(vec![view(Some("All"), "table"), view(None, "cards")], None),
            "N.base  All (table), View 2 (cards)\n"
        );
        assert_eq!(line(Vec::new(), None), "N.base\n");
        assert_eq!(
            line(Vec::new(), Some("Invalid YAML: a\nb")),
            "N.base  Error: Invalid YAML: a b\n"
        );
    }

    #[test]
    fn a_table_is_the_labels_and_one_line_per_row() {
        assert_eq!(
            table(&result(&[["a", "1\n2"], ["b", ""]], None)),
            "Name\tA label\na\t1 2\nb\t\n"
        );
        assert_eq!(table(&result(&[], None)), "Name\tA label\n");
    }

    #[test]
    fn a_grouped_table_has_a_line_per_group_also_an_empty_one() {
        let group = |value: Value, rows| BaseGroup {
            value: BaseCell {
                kind: (!value.is_null()).then(|| "text".into()),
                value,
            },
            rows,
            write: None,
            summaries: None,
        };
        let grouping = BaseGrouping {
            label: "State".into(),
            property: None,
            groups: vec![
                group(json!("open"), 1),
                group(json!("done"), 0),
                group(Value::Null, 1),
            ],
        };
        assert_eq!(
            table(&result(&[["a", "1"], ["b", "2"]], Some(grouping))),
            "Name\tA label\nState: open (1)\na\t1\nState: done (0)\nState: No value (1)\nb\t2\n"
        );
    }

    #[test]
    fn the_warning_names_the_parts() {
        assert_eq!(warning(&[]), None);
        assert_eq!(
            warning(&["summaries".into(), "column file.x".into()]).as_deref(),
            Some("Not supported yet, so not applied: summaries, column file.x")
        );
    }
}
