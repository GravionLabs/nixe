//! The lines a search hit shows, with what the query looks for marked. No I/O: the caller reads
//! the text.

use std::collections::HashMap;

use super::query::{Expr, Leaf, Scope};
use super::search::SearchSnippet;
use super::text_match;
use crate::diacritics::fold_match;

/// Snippets shown per note.
const MAX_SNIPPETS: usize = 3;
/// Characters kept around a match.
const CONTEXT_CHARS: usize = 60;

/// What a query marks in the hits.
pub(super) struct Wanted<'a> {
    /// The words and phrases asked of the whole note.
    terms: Vec<String>,
    /// The `line:` and `section:` parts that are not below a "not".
    scopes: Vec<(Scope, &'a Expr)>,
}

impl<'a> Wanted<'a> {
    pub(super) fn of(q: &'a Expr) -> Self {
        let mut wanted = Self {
            terms: Vec::new(),
            scopes: Vec::new(),
        };
        for leaf in q.leaves() {
            match leaf {
                Leaf::Text(term) => wanted.terms.push(term.highlight.clone()),
                Leaf::Scoped { scope, inner } => wanted.scopes.push((*scope, inner)),
                _ => {}
            }
        }
        wanted
    }

    pub(super) fn is_empty(&self) -> bool {
        self.terms.is_empty() && self.scopes.is_empty()
    }

    /// The char ranges of the scoped terms by 0-based line: in the lines that satisfy a `line:`,
    /// and in the lines of the sections that satisfy a `section:`.
    fn scoped_ranges(&self, body: &str) -> HashMap<usize, Vec<(usize, usize)>> {
        let mut out: HashMap<usize, Vec<(usize, usize)>> = HashMap::new();
        if self.scopes.is_empty() {
            return out;
        }
        let lines: Vec<&str> = body.lines().collect();
        for (scope, inner) in &self.scopes {
            let terms = inner.terms();
            for piece in text_match::pieces(*scope, body) {
                if !text_match::matches(inner, &lines[piece.clone()]) {
                    continue;
                }
                for i in piece {
                    let found = text_match::ranges(&terms, lines[i]);
                    if !found.is_empty() {
                        out.entry(i).or_default().extend(found);
                    }
                }
            }
        }
        out
    }
}

/// The first lines of `body` with something to mark, each shortened around its first match, and
/// the number of such lines.
pub(super) fn snippets(body: &str, wanted: &Wanted) -> (Vec<SearchSnippet>, usize) {
    let scoped = wanted.scoped_ranges(body);
    let mut out = Vec::new();
    let mut matches = 0;
    for (i, line) in body.lines().enumerate() {
        let chars: Vec<char> = line.chars().collect();
        // The line as the index compares it, with the position of each char in the line.
        let (folded, at): (Vec<char>, Vec<usize>) = chars
            .iter()
            .enumerate()
            .filter_map(|(i, c)| Some((fold_match(*c)?, i)))
            .unzip();
        // A range ends before the next kept char, so it takes the marks of its last letter.
        let position = |i: usize| at.get(i).copied().unwrap_or(chars.len());
        let mut ranges: Vec<(usize, usize)> = match_ranges(&folded, &wanted.terms)
            .into_iter()
            .map(|(s, e)| (position(s), position(e)))
            .collect();
        ranges.extend(scoped.get(&i).into_iter().flatten().copied());
        let ranges = merged(ranges);
        if ranges.is_empty() {
            continue;
        }
        matches += 1;
        if out.len() == MAX_SNIPPETS {
            continue;
        }
        let start = ranges[0].0.saturating_sub(CONTEXT_CHARS);
        let end = (ranges[0].1 + CONTEXT_CHARS * 2).min(chars.len());
        let mut text = String::new();
        if start > 0 {
            text.push('…');
        }
        let mut pos = start;
        for (s, e) in ranges.iter().filter(|(s, _)| *s >= start && *s < end) {
            if *s < pos {
                continue;
            }
            let e = (*e).min(end);
            text.extend(&chars[pos..*s]);
            text.push('\u{1}');
            text.extend(&chars[*s..e]);
            text.push('\u{2}');
            pos = e;
        }
        text.extend(&chars[pos..end]);
        if end < chars.len() {
            text.push('…');
        }
        out.push(SearchSnippet {
            line: i + 1,
            text: text.trim().to_string(),
        });
    }
    (out, matches)
}

/// Sorted, non-overlapping `[start, end)` char ranges where a term occurs in a folded line. A word
/// term also matches as a prefix, like the FTS query does.
fn match_ranges(line: &[char], terms: &[String]) -> Vec<(usize, usize)> {
    let mut ranges: Vec<(usize, usize)> = Vec::new();
    for term in terms {
        let t: Vec<char> = term.chars().filter_map(fold_match).collect();
        if t.is_empty() || t.len() > line.len() {
            continue;
        }
        let mut i = 0;
        while i + t.len() <= line.len() {
            let word_start = i == 0 || !line[i - 1].is_alphanumeric();
            if word_start && line[i..i + t.len()] == t[..] {
                let mut end = i + t.len();
                while end < line.len() && line[end].is_alphanumeric() && !term.contains(' ') {
                    end += 1;
                }
                ranges.push((i, end));
                i = end;
            } else {
                i += 1;
            }
        }
    }
    merged(ranges)
}

/// The ranges sorted, those that overlap joined.
fn merged(mut ranges: Vec<(usize, usize)>) -> Vec<(usize, usize)> {
    ranges.sort_unstable();
    let mut merged: Vec<(usize, usize)> = Vec::new();
    for r in ranges {
        match merged.last_mut() {
            Some(last) if r.0 < last.1 => last.1 = last.1.max(r.1),
            _ => merged.push(r),
        }
    }
    merged
}
