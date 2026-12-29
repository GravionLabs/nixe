//! The sets of notes behind a query expression: every leaf is answered with a set of note ids, and
//! the expression combines them. No I/O here: the caller reads the leaves.

use std::collections::HashSet;

use super::query::{Expr, Leaf};

/// The notes of `all` that match `expr`. `answer` returns the notes a leaf is true for; it gets the
/// notes that are still possible, and what it returns beyond them does not count. A query that a
/// note without any of its terms would satisfy (`-a`, an empty one) finds nothing.
pub(super) fn matching<E>(
    expr: &Expr,
    all: &HashSet<i64>,
    mut answer: impl FnMut(&Leaf, &HashSet<i64>) -> Result<HashSet<i64>, E>,
) -> Result<HashSet<i64>, E> {
    if holds_without_terms(expr) {
        return Ok(HashSet::new());
    }
    combine(expr, all, &mut answer)
}

/// Whether a note no leaf is true for satisfies `expr`.
fn holds_without_terms(expr: &Expr) -> bool {
    match expr {
        Expr::All(parts) => parts.iter().all(holds_without_terms),
        Expr::Any(parts) => parts.iter().any(holds_without_terms),
        Expr::Not(part) => !holds_without_terms(part),
        // `line:(-a)` only excludes, as `(-a)` does.
        Expr::Leaf(Leaf::Scoped { inner, .. }) => holds_without_terms(inner),
        // `task:""` asks for a task, which a note can lack.
        Expr::Leaf(Leaf::Task { inner, .. }) => {
            **inner != Expr::All(Vec::new()) && holds_without_terms(inner)
        }
        Expr::Leaf(_) => false,
    }
}

/// The notes of `possible` that match `expr`.
fn combine<E>(
    expr: &Expr,
    possible: &HashSet<i64>,
    answer: &mut impl FnMut(&Leaf, &HashSet<i64>) -> Result<HashSet<i64>, E>,
) -> Result<HashSet<i64>, E> {
    Ok(match expr {
        Expr::All(parts) => {
            let mut left = possible.clone();
            for part in parts {
                if left.is_empty() {
                    break;
                }
                left = combine(part, &left, answer)?;
            }
            left
        }
        Expr::Any(parts) => {
            let mut found = HashSet::new();
            for part in parts {
                let open: HashSet<i64> = possible.difference(&found).copied().collect();
                if open.is_empty() {
                    break;
                }
                found.extend(combine(part, &open, answer)?);
            }
            found
        }
        Expr::Not(part) => {
            let excluded = combine(part, possible, answer)?;
            possible.difference(&excluded).copied().collect()
        }
        Expr::Leaf(leaf) => {
            let found = answer(leaf, possible)?;
            found.intersection(possible).copied().collect()
        }
    })
}
