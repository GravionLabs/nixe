//! A `/regular expression/` of a search query, compiled once when the query is read. No I/O.

use std::ops::Range;

use regex::{Regex, RegexBuilder};

/// The compiled size an expression may have, as in the replace (`vault::replace`).
const SIZE_LIMIT: usize = 1 << 20;

/// An expression as typed, with what it compiles to or why it does not.
#[derive(Debug, Clone)]
pub struct Pattern {
    source: String,
    compiled: Result<Regex, String>,
}

impl PartialEq for Pattern {
    fn eq(&self, other: &Self) -> bool {
        self.source == other.source
    }
}

impl Eq for Pattern {}

impl Pattern {
    /// Upper and lower case are equal, and `^` and `$` stand for the bounds of a line, also of one
    /// that ends with `\r\n`.
    pub(super) fn new(source: &str) -> Self {
        let compiled = RegexBuilder::new(source)
            .case_insensitive(true)
            .multi_line(true)
            .crlf(true)
            .size_limit(SIZE_LIMIT)
            .build()
            .map_err(|error| {
                // A syntax error quotes the expression over several lines; its reason comes last.
                let text = error.to_string();
                text.rsplit("error: ")
                    .next()
                    .unwrap_or_default()
                    .to_string()
            });
        Self {
            source: source.to_string(),
            compiled,
        }
    }

    /// Why the expression cannot be searched for.
    pub fn error(&self) -> Option<&str> {
        self.compiled.as_ref().err().map(String::as_str)
    }

    /// Whether `text` has a match; an expression with an error has none.
    pub(crate) fn is_match(&self, text: &str) -> bool {
        self.compiled.as_ref().is_ok_and(|r| r.is_match(text))
    }

    /// The byte ranges of the matches in `text` that are not empty, in order.
    pub(crate) fn find<'a>(&'a self, text: &'a str) -> impl Iterator<Item = Range<usize>> + 'a {
        self.compiled
            .iter()
            .flat_map(move |r| r.find_iter(text))
            .filter(|m| !m.is_empty())
            .map(|m| m.range())
    }
}
