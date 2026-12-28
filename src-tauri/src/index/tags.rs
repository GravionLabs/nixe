//! Tags compare without regard to case.

use std::collections::{BTreeMap, HashSet};

use rusqlite::Connection;
use serde::Serialize;

use super::{TagCount, NOT_HIGHLIGHT};

/// The case folding (Unicode rules) under which tags are compared. SQLite's `lower` and `LIKE` fold
/// ASCII only, so the index stores folded tags and the operands are folded here too.
pub(crate) fn fold_case(text: &str) -> String {
    text.to_lowercase()
}

/// The tag lists of several roots as one: the counts of tags that differ only in case are added up,
/// in the order of [`super::read::tags`].
pub fn merge_tags(lists: impl IntoIterator<Item = Vec<TagCount>>) -> Vec<TagCount> {
    let mut sums: BTreeMap<String, TagCount> = BTreeMap::new();
    for t in lists.into_iter().flatten() {
        let sum = sums.entry(fold_case(&t.tag)).or_insert_with(|| TagCount {
            tag: t.tag.clone(),
            count: 0,
        });
        sum.count += t.count;
        if t.tag < sum.tag {
            sum.tag = t.tag;
        }
    }
    // Stable: equal counts keep the order of the folded names.
    let mut out: Vec<TagCount> = sums.into_values().collect();
    out.sort_by_key(|t| std::cmp::Reverse(t.count));
    out
}

/// A tag, or a parent of a nested tag, with the notes that carry it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct TagTreeRow {
    pub tag: String,
    /// The notes with exactly this tag.
    pub count: usize,
    /// The notes with this tag or a tag below it, each once.
    pub total: usize,
}

/// Every tag and every parent of a nested tag, ordered by the case-folded tag, so a parent stands
/// before its children. Highlight files do not count.
pub fn tag_tree(conn: &Connection) -> rusqlite::Result<Vec<TagTreeRow>> {
    let mut stmt = conn.prepare(&format!(
        "SELECT t.tag, t.note_id FROM tags t JOIN notes n ON n.id = t.note_id WHERE {NOT_HIGHLIGHT}"
    ))?;
    let pairs = stmt
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    Ok(tree_rows(pairs))
}

/// The rows of [`tag_tree`] from pairs of a written tag and its note. Tags that differ only in case
/// are one row, spelled like the first written one in byte order; a parent nobody writes is spelled
/// as in its first child in byte order.
fn tree_rows(pairs: Vec<(String, i64)>) -> Vec<TagTreeRow> {
    #[derive(Default)]
    struct Row<'a> {
        written: Option<&'a str>,
        /// The first tag below this one and this one's spelling in it.
        child: Option<(&'a str, &'a str)>,
        exact: HashSet<i64>,
        all: HashSet<i64>,
    }
    let mut rows: BTreeMap<String, Row> = BTreeMap::new();
    for (tag, note) in &pairs {
        let row = rows.entry(fold_case(tag)).or_default();
        row.written = Some(row.written.map_or(tag, |w| w.min(tag)));
        row.exact.insert(*note);
        row.all.insert(*note);
        for (at, _) in tag.match_indices('/') {
            let parent = &tag[..at];
            // A frontmatter tag may hold empty levels (`/a`, `a//b`): they are no parents.
            if parent.is_empty() || parent.ends_with('/') {
                continue;
            }
            let row = rows.entry(fold_case(parent)).or_default();
            let child = (tag.as_str(), parent);
            row.child = Some(row.child.map_or(child, |c| c.min(child)));
            row.all.insert(*note);
        }
    }
    rows.into_values()
        .map(|row| TagTreeRow {
            tag: row
                .written
                .or(row.child.map(|(_, spelled)| spelled))
                .unwrap_or_default()
                .to_string(),
            count: row.exact.len(),
            total: row.all.len(),
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::super::tests::{run, setup, write};
    use super::super::{read, search};
    use super::*;

    fn count(tag: &str, count: usize) -> TagCount {
        TagCount {
            tag: tag.to_string(),
            count,
        }
    }

    #[test]
    fn tag_filters_and_the_tag_list_fold_case_with_unicode_rules() {
        let (root, mut conn) = setup("tag-case");
        write(&root, "a.md", "#Übersicht #Work #work");
        write(&root, "b.md", "#ärzte/Nord #work");
        write(&root, "c.md", "#Ärzte");
        run(&mut conn, &root);

        let found = |query: &str| {
            let mut paths: Vec<String> = search::search(&conn, query)
                .unwrap()
                .into_iter()
                .map(|h| h.path)
                .collect();
            paths.sort();
            paths
        };
        assert_eq!(found("tag:Übersicht"), ["a.md"]);
        assert_eq!(found("tag:#übersicht"), ["a.md"]);
        assert_eq!(found("tag:ÄRZTE"), ["b.md", "c.md"]);

        let filtered = |tag: &str| {
            read::notes_filtered(&conn, &[tag.to_string()], "")
                .unwrap()
                .into_iter()
                .map(|n| n.path)
                .collect::<Vec<_>>()
        };
        assert_eq!(filtered("#Übersicht"), ["a.md"]);
        assert_eq!(filtered("ärzte"), ["b.md", "c.md"]);
        assert_eq!(filtered("Work"), ["a.md", "b.md"]);

        assert_eq!(
            read::tags(&conn).unwrap(),
            [
                count("Work", 2),
                count("Ärzte", 1),
                count("ärzte/Nord", 1),
                count("Übersicht", 1),
            ]
        );
    }

    #[test]
    fn tag_counts_of_several_roots_merge_without_regard_to_case() {
        assert_eq!(
            merge_tags([
                vec![count("work", 1), count("Ärzte", 1)],
                vec![count("Work", 2), count("ärzte", 1), count("b", 1)],
            ]),
            [count("Work", 3), count("Ärzte", 2), count("b", 1)]
        );
    }

    #[test]
    fn related_notes_share_tags_without_regard_to_case() {
        let (root, mut conn) = setup("tag-related");
        write(&root, "a.md", "#Übersicht #Work");
        write(&root, "b.md", "#übersicht #work #WORK");
        run(&mut conn, &root);
        let related = read::related(&conn, "a.md").unwrap();
        assert_eq!(related[0].path, "b.md");
        assert_eq!(related[0].reasons, ["2 shared tags"]);
    }
}
