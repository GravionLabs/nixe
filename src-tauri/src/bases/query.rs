//! The query of a view: the rows that match the filters, sorted, limited and grouped.

use std::borrow::Cow;

use rusqlite::Connection;

use super::arrange::{self, Arrangement, Groups, SortKey};
use super::cell::{cell, value_cell, MAX_FORMULA_CELLS};
use super::eval::{self, Context, Work};
use super::expr::Expr;
use super::formula::Formulas;
use super::key::{Key, MAX_FORMULA_KEYS};
use super::result::{BaseColumn, BaseGroup, BaseGrouping, BaseResult, BaseRow};
use super::summary::{Summaries, Values};
use super::{
    cards, filter, kanban, label, list, parse, pick, source_of, Error, Source, CARDS, FILE_NAME,
    KANBAN, LIST, TABLE,
};
use crate::index::read::{self, NoteFile};
use crate::vault::resolve::Resolver;

/// A note that matches the filters, with what places its row.
struct Match<'a> {
    note: &'a NoteFile,
    /// One value per sort key.
    keys: Vec<eval::Value>,
    /// The number of its group; 0 without groups.
    group: usize,
}

/// The file at `path` as `this` sees it: the note of the index, else the file (the base itself),
/// else its path alone (a file that is not indexed yet).
fn this_file<'a>(
    conn: &Connection,
    notes: &'a [NoteFile],
    path: &str,
) -> Result<Cow<'a, NoteFile>, Error> {
    Ok(match notes.iter().find(|n| n.path == path) {
        Some(note) => Cow::Borrowed(note),
        None => Cow::Owned(read::base_file(conn, path).map_err(Error::index)?),
    })
}

/// Answers the view at index `view` of `views` (default: the first table view) of the base `source`
/// from the index. `clicked` is a sort chosen in the tab: it comes before the sort of the view.
/// An error in the filters of the base or of the view, also one a note causes, is an error of the
/// query: no row is ever hidden or shown by a filter that could not be applied. An error in the
/// formula of a column shows in its cell. `now` is the current time of `now()`, `today()` and
/// `relative()`, in milliseconds since the Unix epoch: one for the whole table. `this` is the
/// vault-relative path of the file `this` stands for: the note that embeds the base, else the
/// base file.
///
/// The rows of groups that `groupOrder` hides are dropped, the others are sorted (equal ones stay
/// sorted by path), `limit` keeps the first of them and these are put into their groups.
pub fn query(
    conn: &Connection,
    source: &str,
    view: Option<usize>,
    clicked: Option<&SortKey>,
    this: Option<&str>,
    now: impl Into<crate::moment::Now> + Copy,
) -> Result<BaseResult, Error> {
    let base = parse::parse(source)?;
    let view = pick(&base, view)?;
    let formulas = Formulas::compile(&base.formulas);
    // The global filters and those of the view both have to match.
    let filters = [
        ("filters", base.filters.as_ref()),
        ("view filters", view.filters.as_ref()),
    ]
    .into_iter()
    .map(|(place, value)| {
        filter::compile(value, place, &formulas).map(|filter| filter.map(|f| (place, f)))
    })
    .collect::<Result<Vec<_>, _>>()?;
    let Arrangement {
        sort,
        group_by,
        group_order,
        limit,
    } = arrange::compile(view)?;

    let mut unsupported: Vec<String> = Vec::new();
    let mut columns = Vec::new();
    let mut sources = Vec::new();
    for id in &view.order {
        match source_of(id) {
            Some(source) => {
                columns.push(BaseColumn {
                    id: id.clone(),
                    label: label(&base, id, &source),
                    property: source.property(),
                });
                sources.push(source);
            }
            None => unsupported.push(format!("column {id}")),
        }
    }
    let cards = (view.kind == CARDS)
        .then(|| cards::compile(view, &mut unsupported))
        .transpose()?;
    let kanban = (view.kind == KANBAN)
        .then(|| kanban::compile(view, &mut unsupported))
        .transpose()?;
    let covers = cards
        .as_ref()
        .map(|cards| &cards.covers)
        .or_else(|| kanban.as_ref().map(|kanban| &kanban.covers));
    let list = (view.kind == LIST)
        .then(|| list::compile(view))
        .transpose()?;
    // Without a column no note could be seen or opened.
    if columns.is_empty() {
        columns.push(BaseColumn {
            id: FILE_NAME.into(),
            label: label(&base, FILE_NAME, &Source::FileName),
            property: None,
        });
        sources.push(Source::FileName);
    }

    let summaries = if view.kind == TABLE {
        Summaries::compile(
            view,
            &sources,
            &base.summaries,
            &formulas.patterns,
            &mut unsupported,
        )?
    } else {
        None
    };

    let mut sort_keys = Vec::new();
    let clicked = clicked.map(|key| (key, false));
    for (key, strict) in clicked.into_iter().chain(sort.iter().map(|k| (k, true))) {
        sort_keys.extend(Key::new(key, "sort", strict, &formulas, &mut unsupported)?);
    }
    let group_key = match &group_by {
        Some(key) => Key::new(key, "groupBy", true, &formulas, &mut unsupported)?,
        None => None,
    };
    let mut groups = group_key
        .as_ref()
        .map(|key| Groups::new(key.direction, group_order.as_deref()));

    let index = read::base_notes(conn).map_err(Error::index)?;
    let resolver = Resolver::new(&index.files);
    let this = this
        .map(|path| this_file(conn, &index.notes, path))
        .transpose()?;
    let this = this.as_deref();
    // One for the whole query: a base must not keep the core busy, however many notes there are.
    let work = Work::new();
    let context_of =
        |note| Context::new(note, &resolver, &formulas, now.into(), &work).with_this(this);
    let mut matches: Vec<Match> = Vec::new();
    let mut key_room = MAX_FORMULA_KEYS;
    // A sort by a click has its own, so it takes nothing from the keys of the view.
    let mut click_room = MAX_FORMULA_KEYS;
    'notes: for note in &index.notes {
        let context = context_of(note);
        for (place, filter) in filters.iter().flatten() {
            let matches = context.matches(filter).map_err(|e| {
                format!(
                    "Error in {place}: {} in `{}` for the note `{}`.",
                    e.message, e.source, note.path
                )
            })?;
            if !matches {
                continue 'notes;
            }
        }
        let group = match (&group_key, &mut groups) {
            (Some(key), Some(groups)) => {
                match groups.assign(key.value(&context, "groupBy", &mut key_room)?) {
                    Some(group) => group,
                    None => continue,
                }
            }
            _ => 0,
        };
        let keys = sort_keys
            .iter()
            .map(|key| {
                if !key.strict {
                    return Ok(eval::Value::Null);
                }
                key.value(&context, "sort", &mut key_room)
            })
            .collect::<Result<_, _>>()?;
        matches.push(Match { note, keys, group });
    }
    // A sort by a click comes last: what it takes of the work never fails a filter or a saved sort.
    if sort_keys.iter().any(|key| !key.strict) {
        for m in &mut matches {
            let context = context_of(m.note);
            for (key, value) in sort_keys.iter().zip(&mut m.keys).filter(|(k, _)| !k.strict) {
                *value = key.value(&context, "sort", &mut click_room)?;
            }
        }
    }
    // Stable, so equal rows stay sorted by path.
    matches.sort_by(|a, b| {
        sort_keys
            .iter()
            .zip(a.keys.iter().zip(&b.keys))
            .map(|(key, (a, b))| arrange::compare(a, b, key.direction))
            .find(|order| order.is_ne())
            .unwrap_or(std::cmp::Ordering::Equal)
    });
    matches.truncate(limit.unwrap_or(usize::MAX));

    let mut grouping = match (&group_key, groups) {
        (Some(key), Some(groups)) => {
            let mut sizes = std::collections::HashMap::<usize, usize>::new();
            for m in &matches {
                *sizes.entry(m.group).or_default() += 1;
            }
            let ordered = groups.ordered(|group| sizes.contains_key(&group));
            let places: std::collections::HashMap<usize, usize> = ordered
                .iter()
                .enumerate()
                .map(|(place, (group, _))| (*group, place))
                .collect();
            // Stable, so the rows of a group keep their order.
            matches.sort_by_key(|m| places.get(&m.group).copied());
            let property = key.source.property();
            let mut firsts = std::collections::HashMap::<usize, &NoteFile>::new();
            for m in &matches {
                firsts.entry(m.group).or_insert(m.note);
            }
            // As the first row of the group writes it, else as `groupOrder` does.
            let write = |group: usize, value: &eval::Value| {
                let property = property.as_deref()?;
                if *value == eval::Value::Null {
                    return Some(serde_json::Value::Null);
                }
                let raw = match firsts.get(&group) {
                    Some(first) => context_of(first).property(property)?.value.clone(),
                    None => serde_json::to_value(groups.entry(group)?).ok()?,
                };
                kanban::writable(raw)
            };
            Some(BaseGrouping {
                label: label(&base, &key.id, &key.source),
                property: property.clone(),
                groups: ordered
                    .into_iter()
                    .map(|(group, value)| BaseGroup {
                        write: write(group, &value),
                        value: value_cell(value),
                        rows: sizes.get(&group).copied().unwrap_or(0),
                        summaries: None,
                    })
                    .collect(),
            })
        }
        _ => None,
    };

    let mut room = MAX_FORMULA_CELLS;
    let mut values: Vec<Values> = vec![Vec::new(); sources.len()];
    let rows: Vec<BaseRow> = matches
        .into_iter()
        .map(|m| {
            let context = context_of(m.note);
            let cells = sources
                .iter()
                .zip(&mut values)
                .enumerate()
                .map(|(i, (source, values))| {
                    let summed = summaries.as_ref().is_some_and(|s| s.sums(i));
                    cell(&context, source, &mut room, summed.then_some(values))
                })
                .collect();
            let cover = covers.and_then(|covers| covers.cover(&context, &resolver));
            BaseRow {
                path: m.note.path.clone(),
                note: m.note.note,
                cells,
                cover,
            }
        })
        .collect();
    // A summary formula reads no note, so it is evaluated on none.
    let no_note = NoteFile::default();
    let evaluate =
        |expr: &Expr, list: &eval::Value| context_of(&no_note).with_values(list).eval(expr);
    let mut summary_room = MAX_FORMULA_CELLS;
    // The footer first: a large grouped table must not leave it without room.
    let footer = summaries
        .as_ref()
        .map(|s| s.over(&values, 0..rows.len(), &mut summary_room, &evaluate));
    if let (Some(summaries), Some(grouping)) = (&summaries, &mut grouping) {
        let mut start = 0;
        for group in &mut grouping.groups {
            let rows = start..start + group.rows;
            group.summaries = Some(summaries.over(&values, rows, &mut summary_room, &evaluate));
            start += group.rows;
        }
    }
    Ok(BaseResult {
        summaries: footer,
        view: view.name.clone(),
        columns,
        rows,
        grouping,
        cards: cards.map(|cards| cards.settings),
        list,
        kanban: kanban.map(|kanban| kanban.settings),
        unsupported,
    })
}
