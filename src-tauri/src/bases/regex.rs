//! Regular expressions `/pattern/flags`, written as in JavaScript and run by the crate `regex`,
//! which has no backtracking: a search takes linear time in the length of the text, whatever the
//! pattern. Patterns come from files of the vault, so their size, the text and the work are limited.
//! No other module of the bases uses the crate.

mod translate;

use std::cell::Cell;

use ::regex::{Captures, Error, Regex, RegexBuilder};

use super::functions::{too_large, MAX_SIZE};

/// Most bytes of a pattern as it is written.
const MAX_PATTERN: usize = 1000;
/// The compiled size up to which a byte of text counts 1. The crate may go through the whole
/// pattern for every byte, so a pattern of twice the size counts twice.
const SMALL: usize = 1 << 12;
/// What a byte of text counts with a pattern of the largest size; a larger one is refused.
const MAX_WEIGHT: usize = 128;
/// Most patterns of a base; one above 32 KiB counts as several, see `cost`.
const MAX_PATTERNS: usize = 1000;

/// Counts work; an error when the query has none left.
pub type Charge<'a> = &'a dyn Fn(usize) -> Result<(), String>;

/// A compiled pattern.
#[derive(Debug, Clone)]
pub struct Pattern {
    regex: Regex,
    /// The flag `g`: `replace` changes every match.
    global: bool,
    /// What a byte of text counts.
    weight: usize,
    /// The pattern as it is written.
    written: String,
}

impl PartialEq for Pattern {
    fn eq(&self, other: &Self) -> bool {
        self.written == other.written
    }
}

/// The patterns a base may still compile: they take time and memory, however short they are.
#[derive(Debug)]
pub struct Patterns {
    left: Cell<usize>,
}

impl Default for Patterns {
    fn default() -> Self {
        Patterns {
            left: Cell::new(MAX_PATTERNS),
        }
    }
}

impl Patterns {
    /// Compiles `/source/flags`, unless the base has too many patterns.
    pub fn compile(&self, source: &str, flags: &str) -> Result<Pattern, String> {
        if self.left.get() == 0 {
            return Err("the base has too many regular expressions".into());
        }
        let pattern = compile(source, flags);
        // A pattern that is refused may have taken as long as the largest one.
        let cost = cost(pattern.as_ref().map_or(MAX_WEIGHT, |p| p.weight));
        self.left.set(self.left.get().saturating_sub(cost));
        pattern
    }
}

/// How many patterns one with this weight counts as.
fn cost(weight: usize) -> usize {
    (weight / 8).max(1)
}

/// Compiles `/source/flags`; the error says what is wrong, without naming the expression.
pub fn compile(source: &str, flags: &str) -> Result<Pattern, String> {
    if source.len() > MAX_PATTERN {
        return Err(format!(
            "a pattern has at most {MAX_PATTERN} bytes, found {}",
            source.len()
        ));
    }
    for (i, flag) in flags.char_indices() {
        if !"gimsu".contains(flag) {
            return Err(format!(
                "unknown flag `{flag}` of a pattern; use `g`, `i`, `m`, `s` or `u`"
            ));
        }
        if flags[..i].contains(flag) {
            return Err(format!("the flag `{flag}` of a pattern is repeated"));
        }
    }
    let has = |flag: char| flags.contains(flag);
    let translated = translate::translate(source, has('s'), has('u'))?;
    let weights = std::iter::successors(Some(1), |weight| Some(weight * 2));
    for weight in weights.take_while(|weight| *weight <= MAX_WEIGHT) {
        let built = RegexBuilder::new(&translated)
            .case_insensitive(has('i'))
            .multi_line(has('m'))
            // Also a carriage return ends a line.
            .crlf(has('m'))
            .size_limit(SMALL * weight)
            .build();
        match built {
            Ok(regex) => {
                return Ok(Pattern {
                    regex,
                    global: has('g'),
                    weight,
                    written: format!("/{source}/{flags}"),
                })
            }
            Err(Error::CompiledTooBig(_)) => {}
            Err(error) => {
                // The last line says what is wrong, the others show the translated pattern.
                let error = error.to_string();
                let reason = error.lines().last().unwrap_or_default();
                let reason = reason.trim_start_matches("error: ");
                return Err(format!("invalid pattern: {reason}"));
            }
        }
    }
    Err("the pattern is too large".into())
}

impl Pattern {
    /// Counts the first search in `text`; an error when the text is too long.
    fn start(&self, text: &str, charge: Charge) -> Result<(), String> {
        if text.len() > MAX_SIZE {
            return Err(format!(
                "a pattern searches at most {MAX_SIZE} bytes of text, found {}",
                text.len()
            ));
        }
        charge(1 + text.len() * self.weight)
    }

    /// The first match at `at` or later. A search after the first one counts the whole rest of the
    /// text: it may read all of it again, also when its match is short (`/a(?:.*b)?/`).
    fn find<'t>(
        &self,
        text: &'t str,
        at: usize,
        charge: Charge,
    ) -> Result<Option<Captures<'t>>, String> {
        if at > text.len() {
            return Ok(None);
        }
        if at > 0 {
            charge(self.regex.captures_len() + (text.len() - at) * self.weight)?;
        }
        Ok(self.regex.captures_at(text, at))
    }

    /// Whether the pattern matches somewhere in `text`.
    pub fn matches(&self, text: &str, charge: Charge) -> Result<bool, String> {
        self.start(text, charge)?;
        Ok(self.regex.is_match(text))
    }

    /// `text` with the first match, or with the flag `g` every match, replaced by `to`.
    pub fn replace(&self, text: &str, to: &str, charge: Charge) -> Result<String, String> {
        self.start(text, charge)?;
        charge(to.len())?;
        let parts = parts(to, self.regex.captures_len() - 1);
        let mut out = String::new();
        let mut push = |s: &str| {
            if out.len() + s.len() > MAX_SIZE {
                return Err(too_large());
            }
            out.push_str(s);
            Ok(())
        };
        let mut copied = 0;
        let mut at = 0;
        while let Some(captures) = self.find(text, at, charge)? {
            let Some(found) = captures.get(0) else { break };
            push(&text[copied..found.start()])?;
            charge(parts.len())?;
            for part in &parts {
                push(match part {
                    Part::Text(s) => s,
                    Part::Group(n) => captures.get(*n).map_or("", |group| group.as_str()),
                })?;
            }
            copied = found.end();
            // An empty match is not found again.
            at = if found.is_empty() {
                after(text, copied)
            } else {
                copied
            };
            if !self.global {
                break;
            }
        }
        push(&text[copied..])?;
        Ok(out)
    }

    /// At most the first `limit` parts of `text` between the matches. As in JavaScript the groups
    /// of a match are parts too, `None` for one that took no part in it.
    pub fn split<'t>(
        &self,
        text: &'t str,
        limit: usize,
        charge: Charge,
    ) -> Result<Vec<Option<&'t str>>, String> {
        self.start(text, charge)?;
        if limit == 0 || (text.is_empty() && self.regex.is_match(text)) {
            return Ok(Vec::new());
        }
        let mut out = Vec::new();
        let mut start = 0;
        let mut at = 0;
        while let Some(captures) = self.find(text, at, charge)? {
            let Some(found) = captures.get(0).filter(|m| m.start() < text.len()) else {
                break;
            };
            // An empty match directly behind the last one separates nothing.
            if found.end() == start {
                at = after(text, start);
                continue;
            }
            out.push(Some(&text[start..found.start()]));
            out.extend(captures.iter().skip(1).map(|g| g.map(|g| g.as_str())));
            if out.len() >= limit {
                out.truncate(limit);
                return Ok(out);
            }
            if out.len() > MAX_SIZE {
                return Err(too_large());
            }
            start = found.end();
            at = start;
        }
        out.push(Some(&text[start..]));
        Ok(out)
    }
}

/// The position after the character at `at`; behind the end of `text` when there is none.
fn after(text: &str, at: usize) -> usize {
    at + text[at..].chars().next().map_or(1, char::len_utf8)
}

/// A part of a replacement.
#[derive(Debug)]
enum Part<'a> {
    Text(&'a str),
    /// What the group matched; 0 is the whole match.
    Group(usize),
}

/// The parts of the replacement `to` for a pattern with `groups` groups: `$1` to `$99`, `$&` and
/// `$$`. Any other `$` stays as it is written, also one of a group the pattern does not have.
fn parts(to: &str, groups: usize) -> Vec<Part<'_>> {
    let mut out = Vec::new();
    let mut rest = to;
    while let Some(dollar) = rest.find('$') {
        let (before, tail) = rest.split_at(dollar);
        let bytes = tail.as_bytes();
        let digit = |i: usize| {
            let byte = bytes.get(i).filter(|b| b.is_ascii_digit())?;
            Some(usize::from(byte - b'0'))
        };
        let known = |n: usize| (1..=groups).contains(&n);
        // Two digits when there is such a group, else one.
        let two = digit(1).and_then(|a| Some(a * 10 + digit(2)?));
        let (part, used) = match (bytes.get(1), two, digit(1)) {
            (Some(b'$'), ..) => (Part::Text("$"), 2),
            (Some(b'&'), ..) => (Part::Group(0), 2),
            (_, Some(n), _) if known(n) => (Part::Group(n), 3),
            (_, _, Some(n)) if known(n) => (Part::Group(n), 2),
            _ => (Part::Text("$"), 1),
        };
        if !before.is_empty() {
            out.push(Part::Text(before));
        }
        out.push(part);
        rest = &tail[used..];
    }
    if !rest.is_empty() {
        out.push(Part::Text(rest));
    }
    out
}
