//! Whether a query expression is true for a piece of text: a line or a section of a note, or the
//! text of a task. Words
//! are compared as the FTS5 tokenizer of the index does. No I/O.

use std::ops::Range;

use super::query::{Expr, Leaf, Scope, Term};
use crate::diacritics::fold_match;
use crate::vault::meta::sections::sections;

/// A word of a text, folded, with its range of chars in its line.
struct Word {
    text: String,
    chars: Range<usize>,
}

/// The runs of letters and digits of `line`.
fn words(line: &str) -> Vec<Word> {
    let mut out: Vec<Word> = Vec::new();
    let mut open = false;
    for (i, c) in line.chars().enumerate() {
        match fold_match(c) {
            // A combining mark belongs to the letter before it.
            None => {
                if let Some(word) = out.last_mut().filter(|_| open) {
                    word.chars.end = i + 1;
                }
            }
            Some(folded) if folded.is_alphanumeric() => {
                match out.last_mut().filter(|_| open) {
                    Some(word) => {
                        word.text.push(folded);
                        word.chars.end = i + 1;
                    }
                    None => out.push(Word {
                        text: folded.to_string(),
                        chars: i..i + 1,
                    }),
                }
                open = true;
            }
            Some(_) => open = false,
        }
    }
    out
}

/// The positions in `haystack` of the words of `term`, in a row; the last word of a bare word
/// also as the start of one, as in its `MATCH` expression.
fn found<'a>(haystack: &'a [Word], term: &Term) -> impl Iterator<Item = Range<usize>> + 'a {
    let wanted: Vec<String> = words(&term.highlight).into_iter().map(|w| w.text).collect();
    let prefix = term.fts.ends_with('*');
    let starts = if wanted.is_empty() {
        0
    } else {
        (haystack.len() + 1).saturating_sub(wanted.len())
    };
    (0..starts).filter_map(move |at| {
        let all = wanted.iter().enumerate().all(|(i, wanted_word)| {
            let word = &haystack[at + i].text;
            if prefix && i + 1 == wanted.len() {
                word.starts_with(wanted_word)
            } else {
                word == wanted_word
            }
        });
        all.then(|| at..at + wanted.len())
    })
}

/// Whether the text of `lines` satisfies `expr`; a text without a word satisfies nothing.
pub(super) fn matches(expr: &Expr, lines: &[&str]) -> bool {
    let haystack: Vec<Word> = lines.iter().flat_map(|line| words(line)).collect();
    !haystack.is_empty() && satisfies(expr, &haystack)
}

/// Whether the text of a task satisfies `expr`; an empty one asks for any task, also one without
/// a word.
pub(super) fn task_matches(expr: &Expr, text: &str) -> bool {
    matches!(expr, Expr::All(parts) if parts.is_empty()) || matches(expr, &[text])
}

fn satisfies(expr: &Expr, haystack: &[Word]) -> bool {
    match expr {
        Expr::All(parts) => parts.iter().all(|p| satisfies(p, haystack)),
        Expr::Any(parts) => parts.iter().any(|p| satisfies(p, haystack)),
        Expr::Not(part) => !satisfies(part, haystack),
        Expr::Leaf(Leaf::Text(term)) => term.ignored || found(haystack, term).next().is_some(),
        // A scope holds text only.
        Expr::Leaf(_) => false,
    }
}

/// The `[start, end)` char ranges of `line` where one of `terms` occurs.
pub(super) fn ranges(terms: &[&Term], line: &str) -> Vec<(usize, usize)> {
    let haystack = words(line);
    terms
        .iter()
        .flat_map(|term| {
            found(&haystack, term)
                .map(|at| {
                    let (first, last) = (&haystack[at.start], &haystack[at.end - 1]);
                    (first.chars.start, last.chars.end)
                })
                .collect::<Vec<_>>()
        })
        .collect()
}

/// The pieces of the note `text` that `scope` asks about, as ranges of 0-based line numbers.
pub(super) fn pieces(scope: Scope, text: &str) -> Vec<Range<usize>> {
    match scope {
        Scope::Line => (0..text.lines().count()).map(|i| i..i + 1).collect(),
        Scope::Section => sections(text),
    }
}

/// Whether a piece of the note `text` satisfies `expr`.
pub(super) fn holds(scope: Scope, expr: &Expr, text: &str) -> bool {
    let lines: Vec<&str> = text.lines().collect();
    pieces(scope, text)
        .into_iter()
        .any(|piece| matches(expr, &lines[piece]))
}
