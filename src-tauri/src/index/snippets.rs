//! The lines a search hit shows, with what the query looks for marked. No I/O: the caller reads
//! the text.

use std::collections::HashMap;

use super::query::{Expr, Leaf, Pattern, Scope};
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
    /// The expressions asked of the whole note.
    patterns: Vec<&'a Pattern>,
    /// The `line:` and `section:` parts that are not below a "not".
    scopes: Vec<(Scope, &'a Expr)>,
    /// The task operators that are not below a "not": the state they ask for and their expression.
    pub(super) tasks: Vec<(Option<bool>, &'a Expr)>,
}

impl<'a> Wanted<'a> {
    pub(super) fn of(q: &'a Expr) -> Self {
        let mut wanted = Self {
            terms: Vec::new(),
            patterns: Vec::new(),
            scopes: Vec::new(),
            tasks: Vec::new(),
        };
        for leaf in q.leaves() {
            match leaf {
                Leaf::Text(term) => wanted.terms.push(term.highlight.clone()),
                Leaf::Regex(pattern) => wanted.patterns.push(pattern),
                Leaf::Scoped { scope, inner } => wanted.scopes.push((*scope, inner)),
                Leaf::Task { done, inner } => wanted.tasks.push((*done, inner)),
                _ => {}
            }
        }
        wanted
    }

    pub(super) fn is_empty(&self) -> bool {
        self.terms.is_empty()
            && self.patterns.is_empty()
            && self.scopes.is_empty()
            && self.tasks.is_empty()
    }

    /// The char ranges by 0-based line of the expressions, and of what is asked of a scope: in the
    /// lines that satisfy a `line:`, and in the lines of the sections that satisfy a `section:`.
    /// A range is empty where a match starts at the end of its line.
    fn line_ranges(&self, body: &str) -> HashMap<usize, Vec<(usize, usize)>> {
        let mut out: HashMap<usize, Vec<(usize, usize)>> = HashMap::new();
        for pattern in &self.patterns {
            for (line, range) in text_match::pattern_ranges(pattern, body) {
                out.entry(line).or_default().push(range);
            }
        }
        if self.scopes.is_empty() {
            return out;
        }
        let lines: Vec<&str> = body.lines().collect();
        for (scope, inner) in &self.scopes {
            let (terms, patterns) = (inner.terms(), inner.patterns());
            for piece in text_match::pieces(*scope, body) {
                if !text_match::matches(inner, &lines[piece.clone()]) {
                    continue;
                }
                let text = lines[piece.clone()].join("\n");
                for pattern in &patterns {
                    for (line, range) in text_match::pattern_ranges(pattern, &text) {
                        out.entry(piece.start + line).or_default().push(range);
                    }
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

/// The char ranges of the terms and expressions of `expr` in a task line, behind its checkbox.
fn task_ranges(expr: &Expr, line: &str) -> Vec<(usize, usize)> {
    // Quote and list markers hold no `]`, so the first one closes the checkbox.
    let checkbox = line.chars().position(|c| c == ']').unwrap_or(0);
    let mut found = text_match::ranges(&expr.terms(), line);
    found.retain(|&(start, _)| start > checkbox);
    // An expression is asked of the text of the task, so `^` stands right behind the checkbox.
    let behind: String = line.chars().skip(checkbox + 1).collect();
    let text = behind.trim_start();
    let offset = line.chars().count() - text.chars().count();
    for pattern in expr.patterns() {
        let ranges = text_match::pattern_ranges(pattern, text);
        found.extend(
            ranges
                .into_iter()
                .map(|(_, (s, e))| (s + offset, e + offset)),
        );
    }
    found
}

/// The first lines of `body` with something to mark or a task asked for, each shortened around its
/// first match, and the number of such lines. `tasks` are the 1-based lines of the matching tasks.
pub(super) fn snippets(
    body: &str,
    wanted: &Wanted,
    tasks: &[(usize, &Expr)],
) -> (Vec<SearchSnippet>, usize) {
    let by_line = wanted.line_ranges(body);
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
        let found = by_line.get(&i);
        ranges.extend(found.into_iter().flatten().filter(|(s, e)| s < e));
        // Listed also without a mark: a task asked for, or a match that starts at the line end.
        let mut listed = found.is_some();
        for (_, expr) in tasks.iter().filter(|(at, _)| *at == i + 1) {
            listed = true;
            ranges.extend(task_ranges(expr, line));
        }
        let ranges = merged(ranges);
        if ranges.is_empty() && !listed {
            continue;
        }
        matches += 1;
        if out.len() == MAX_SNIPPETS {
            continue;
        }
        let first = ranges.first().copied().unwrap_or_default();
        let start = first.0.saturating_sub(CONTEXT_CHARS);
        // A long match, as of an expression, does not lengthen the snippet without end.
        let shown = first.1.min(first.0 + CONTEXT_CHARS * 2);
        let end = (shown + CONTEXT_CHARS * 2).min(chars.len());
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
