//! How `matching` combines the sets of the leaves.

use std::collections::{HashMap, HashSet};
use std::convert::Infallible;

use super::query::{Expr, Leaf};
use super::query_eval::matching;

fn leaf(name: &str) -> Expr {
    Expr::Leaf(Leaf::Tag(name.into()))
}

fn not(part: Expr) -> Expr {
    Expr::Not(Box::new(part))
}

/// The notes 1 to 4 that match; `a` is true for 1 and 2, `b` for 2 and 3, `gone` for no note of
/// the index.
fn found(expr: Expr) -> Vec<i64> {
    let answers: HashMap<&str, Vec<i64>> =
        HashMap::from([("a", vec![1, 2]), ("b", vec![2, 3]), ("gone", vec![9])]);
    let found = matching(&expr, &HashSet::from([1, 2, 3, 4]), |leaf, _| {
        let Leaf::Tag(name) = leaf else {
            panic!("only tags here");
        };
        Ok::<_, Infallible>(answers[name.as_str()].iter().copied().collect())
    });
    let mut found: Vec<i64> = found.unwrap().into_iter().collect();
    found.sort();
    found
}

#[test]
fn all_any_and_not_combine_the_sets() {
    let (a, b) = (|| leaf("a"), || leaf("b"));
    assert_eq!(found(Expr::All(vec![a(), b()])), [2]);
    assert_eq!(found(Expr::Any(vec![a(), b()])), [1, 2, 3]);
    assert_eq!(found(Expr::All(vec![a(), not(b())])), [1]);
    assert_eq!(
        found(Expr::All(vec![a(), not(Expr::Any(vec![a(), b()]))])),
        [] as [i64; 0]
    );
    assert_eq!(found(Expr::Any(vec![a(), not(b())])), [] as [i64; 0]);
    assert_eq!(
        found(Expr::All(vec![a(), Expr::Any(vec![not(a()), b()])])),
        [2]
    );
    assert_eq!(found(not(not(b()))), [2, 3]);
    assert_eq!(found(leaf("gone")), [] as [i64; 0]);
}

#[test]
fn a_query_that_a_note_without_its_terms_satisfies_finds_nothing() {
    for expr in [
        Expr::All(vec![]),
        not(leaf("a")),
        Expr::All(vec![not(leaf("a")), not(leaf("b"))]),
        Expr::Any(vec![leaf("a"), not(leaf("b"))]),
    ] {
        assert_eq!(found(expr.clone()), [] as [i64; 0], "{expr:?}");
    }
}

#[test]
fn a_leaf_sees_the_notes_still_possible_and_no_leaf_is_read_for_none() {
    let mut asked = Vec::new();
    let expr = Expr::All(vec![leaf("one"), leaf("none"), leaf("never")]);
    let found = matching(&expr, &HashSet::from([1, 2]), |leaf, possible| {
        let Leaf::Tag(name) = leaf else {
            panic!("only tags here");
        };
        asked.push((name.clone(), possible.len()));
        Ok::<_, Infallible>(if name == "one" {
            HashSet::from([1])
        } else {
            HashSet::new()
        })
    });
    assert_eq!(found, Ok(HashSet::new()));
    assert_eq!(asked, [("one".to_string(), 2), ("none".to_string(), 1)]);
}

#[test]
fn a_leaf_that_fails_fails_the_query() {
    let found = matching(&leaf("a"), &HashSet::from([1]), |_, _| Err("unreadable"));
    assert_eq!(found, Err("unreadable"));
}
