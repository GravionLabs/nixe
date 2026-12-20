//! Tags compare without regard to case.

use std::collections::BTreeMap;

use super::TagCount;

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
