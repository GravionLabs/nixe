//! Find and replace across the vault (#115): a preview of every replacement as a diff, and one
//! batch that writes the notes. `.obsidian/`, `.git/` and `.trash/` are never read or written
//! (`walk_vault` skips them, and `apply` refuses their paths).

use std::fs;
use std::path::Path;

use regex::{Regex, RegexBuilder};
use serde::{Deserialize, Serialize};

use super::resolve::is_markdown_path;
use super::{walk_vault, SKIPPED_DIRS};
use crate::write::{self, Again, Rewritten};

/// Matches listed per note in a preview; the rest are counted but not listed.
const MAX_MATCHES_PER_NOTE: usize = 200;

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Options {
    pub find: String,
    pub replace: String,
    /// `find` is a regular expression; `replace` may use `$1`, `${name}`.
    #[serde(default)]
    pub regex: bool,
    #[serde(default)]
    pub case_sensitive: bool,
    #[serde(default)]
    pub whole_word: bool,
}

/// What the user left out of the batch.
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Exclusions {
    /// Vault-relative notes that are left alone.
    #[serde(default)]
    pub notes: Vec<String>,
    /// `(note, match)`: the 0-based match of the note (the `index` of the preview) is kept.
    #[serde(default)]
    pub matches: Vec<(String, usize)>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Replacement {
    /// 0-based number of the match in its note.
    pub index: usize,
    /// 1-based line where the match starts.
    pub line: usize,
    /// The lines of the match before the replacement.
    pub before: String,
    /// The same lines after it.
    pub after: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NoteReplacements {
    pub path: String,
    /// Matches in the note, also those beyond the listed ones.
    pub count: usize,
    pub replacements: Vec<Replacement>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Applied {
    pub notes: usize,
    pub replacements: usize,
    /// Vault-relative paths of the notes that were written.
    pub paths: Vec<String>,
}

fn build(opts: &Options) -> Result<Regex, String> {
    if opts.find.is_empty() {
        return Err("nothing to find".into());
    }
    let mut pattern = if opts.regex {
        opts.find.clone()
    } else {
        regex::escape(&opts.find)
    };
    if opts.whole_word {
        pattern = format!(r"\b(?:{pattern})\b");
    }
    RegexBuilder::new(&pattern)
        .case_insensitive(!opts.case_sensitive)
        .multi_line(true)
        .size_limit(1 << 20)
        .build()
        .map_err(|e| format!("invalid pattern: {e}"))
}

/// The text a match is replaced with.
fn expand(re: &Regex, opts: &Options, text: &str, m: &regex::Match) -> String {
    if !opts.regex {
        return opts.replace.clone();
    }
    // `captures_at` keeps the look-around context of the whole text.
    match re.captures_at(text, m.start()) {
        Some(caps) if caps.get(0).is_some_and(|c| c.start() == m.start()) => {
            let mut out = String::new();
            caps.expand(&opts.replace, &mut out);
            out
        }
        _ => opts.replace.clone(),
    }
}

struct Found {
    start: usize,
    end: usize,
    with: String,
}

/// The non-empty matches of `text`, each with its replacement.
fn find_all(re: &Regex, opts: &Options, text: &str) -> Vec<Found> {
    re.find_iter(text)
        .filter(|m| !m.as_str().is_empty())
        .map(|m| Found {
            start: m.start(),
            end: m.end(),
            with: expand(re, opts, text, &m),
        })
        .collect()
}

fn line_start(text: &str, at: usize) -> usize {
    text[..at].rfind('\n').map_or(0, |i| i + 1)
}

fn line_end(text: &str, at: usize) -> usize {
    text[at..].find('\n').map_or(text.len(), |i| at + i)
}

fn trim_eol(s: &str) -> &str {
    s.strip_suffix('\r').unwrap_or(s)
}

fn is_skipped(path: &str) -> bool {
    path.split('/').any(|part| SKIPPED_DIRS.contains(&part))
}

fn read_note(root: &Path, path: &str) -> Option<String> {
    String::from_utf8(fs::read(root.join(path)).ok()?).ok()
}

fn notes(root: &Path) -> Vec<String> {
    walk_vault(root)
        .into_iter()
        .map(|f| f.path)
        .filter(|p| is_markdown_path(p) && !is_skipped(p))
        .collect()
}

/// Every replacement `opts` would make, per note; writes nothing.
pub fn preview(root: &Path, opts: &Options) -> Result<Vec<NoteReplacements>, String> {
    let re = build(opts)?;
    let mut out = Vec::new();
    for path in notes(root) {
        let Some(text) = read_note(root, &path) else {
            continue;
        };
        let found = find_all(&re, opts, &text);
        if found.is_empty() {
            continue;
        }
        let replacements = found
            .iter()
            .enumerate()
            .take(MAX_MATCHES_PER_NOTE)
            .map(|(index, f)| {
                let from = line_start(&text, f.start);
                let to = line_end(&text, f.end);
                let before = &text[from..to];
                let after = format!("{}{}{}", &text[from..f.start], f.with, &text[f.end..to]);
                Replacement {
                    index,
                    line: text[..f.start].matches('\n').count() + 1,
                    before: trim_eol(before).to_string(),
                    after: trim_eol(&after).to_string(),
                }
            })
            .collect();
        out.push(NoteReplacements {
            path,
            count: found.len(),
            replacements,
        });
    }
    Ok(out)
}

/// `text` with the matches that are not excluded replaced; the number of replacements.
fn replace_text(
    re: &Regex,
    opts: &Options,
    text: &str,
    path: &str,
    excluded: &Exclusions,
) -> (String, usize) {
    let mut out = String::with_capacity(text.len());
    let mut last = 0;
    let mut n = 0;
    for (index, f) in find_all(re, opts, text).iter().enumerate() {
        if excluded
            .matches
            .iter()
            .any(|(p, i)| p == path && *i == index)
        {
            continue;
        }
        out.push_str(&text[last..f.start]);
        out.push_str(&f.with);
        last = f.end;
        n += 1;
    }
    out.push_str(&text[last..]);
    (out, n)
}

/// A note `apply` has read, with the text it is to get.
struct Planned {
    path: String,
    read: String,
    content: String,
    replacements: usize,
}

fn plan(root: &Path, re: &Regex, opts: &Options, excluded: &Exclusions) -> Vec<Planned> {
    let mut planned = Vec::new();
    for path in notes(root) {
        if excluded.notes.contains(&path) {
            continue;
        }
        let Some(read) = read_note(root, &path) else {
            continue;
        };
        let (content, replacements) = replace_text(re, opts, &read, &path, excluded);
        if replacements > 0 {
            planned.push(Planned {
                path,
                read,
                content,
                replacements,
            });
        }
    }
    planned
}

fn write_planned(
    root: &Path,
    re: &Regex,
    opts: &Options,
    excluded: &Exclusions,
    planned: Vec<Planned>,
) -> Result<Applied, String> {
    let mut paths = Vec::new();
    let mut failed = Vec::new();
    let mut replacements = 0;
    for note in planned {
        let Planned {
            path,
            read,
            content,
            replacements: mut n,
        } = note;
        let again = |now: &str| {
            // The excluded matches are numbers in the old text.
            if excluded.matches.iter().any(|(p, _)| *p == path) {
                return Again::Skip;
            }
            let (content, found) = replace_text(re, opts, now, &path, excluded);
            n = found;
            if found == 0 {
                Again::Keep
            } else {
                Again::Write(content)
            }
        };
        let abs = root.join(&path);
        match write::rewrite_text_file(root, &abs, Some(&read), &content, again) {
            Ok(Rewritten::Written) => {
                replacements += n;
                paths.push(path);
            }
            Ok(Rewritten::Kept) => {}
            Ok(Rewritten::Skipped) => failed.push(write::skipped(&path)),
            Err(e) => failed.push(e),
        }
    }
    if !failed.is_empty() {
        return Err(format!(
            "{} of {} notes could not be written: {}",
            failed.len(),
            failed.len() + paths.len(),
            failed.join("; ")
        ));
    }
    Ok(Applied {
        notes: paths.len(),
        replacements,
        paths,
    })
}

/// Replaces in every note that is not excluded, as one batch: all results are computed before the
/// first write, so an invalid pattern or an unreadable note changes nothing. A note that changed
/// meanwhile is computed again, once; when it cannot be, it is skipped. Skipped notes and failed
/// writes are reported after the others went through.
pub fn apply(root: &Path, opts: &Options, excluded: &Exclusions) -> Result<Applied, String> {
    let re = build(opts)?;
    let planned = plan(root, &re, opts, excluded);
    write_planned(root, &re, opts, excluded, planned)
}

/// `apply` under the vault lock (#1588), after a commit of the open changes in a Git vault.
/// Nothing to commit is fine; any other failure of the commit stops before the first write.
pub fn apply_with_checkpoint(
    root: &Path,
    opts: &Options,
    excluded: &Exclusions,
    fallback: Option<&crate::git::Identity>,
) -> Result<Applied, String> {
    build(opts)?;
    crate::git::lock::locked(root, || -> Result<Applied, String> {
        if crate::git::vault_status(root)?.is_some() {
            let first = opts.find.lines().next().unwrap_or("");
            let message = format!("Before replacing \"{first}\"");
            match crate::git::vault_commit(root, Some(&message), fallback) {
                Ok(_) => {}
                Err(e) if e.code == crate::command_error::ErrorCode::NothingToSave => {}
                Err(e) => return Err(format!("could not commit before the replacement: {e}")),
            }
        }
        apply(root, opts, excluded)
    })
}

#[cfg(test)]
mod tests;
