//! Which notes are daily notes: the reverse of the date format of `moment`.

use std::path::Path;

use chrono::NaiveDate;
use regex::Regex;

use super::{Locale, DEFAULT_FORMAT, GERMAN_MONTHS, MONTHS, TOKENS};
use crate::fileops;

/// Which vault paths are daily notes: `folder/format.md`, read like `parseDailyPath` in
/// `src/app/core/daily/daily-core.ts`. Without a daily folder the format may match below any folder.
#[derive(Debug)]
pub struct DailyPattern {
    folder: Option<String>,
    /// `None` when the format has no year, month and day to read.
    name: Option<(Regex, Vec<Part>)>,
}

/// What a capture group of a note pattern holds.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum Part {
    Year,
    ShortYear,
    Month,
    MonthName,
    Day,
    Week,
}

/// The default format in the vault root.
impl Default for DailyPattern {
    fn default() -> DailyPattern {
        DailyPattern::new(None, None, Locale::En)
    }
}

impl DailyPattern {
    pub fn new(folder: Option<&str>, format: Option<&str>, locale: Locale) -> DailyPattern {
        let format = format
            .map(str::trim)
            .filter(|f| !f.is_empty())
            .unwrap_or(DEFAULT_FORMAT);
        let mut source = String::from("^");
        let mut parts = Vec::new();
        let format = format.trim_matches('/');
        push_pattern(&mut source, &mut parts, format, locale, false);
        source.push('$');
        let has = |wanted: &[Part]| parts.iter().any(|p| wanted.contains(p));
        let readable = has(&[Part::Year, Part::ShortYear])
            && has(&[Part::Month, Part::MonthName])
            && has(&[Part::Day]);
        DailyPattern {
            folder: pattern_folder(folder),
            name: readable
                .then(|| Regex::new(&source).ok())
                .flatten()
                .map(|re| (re, parts)),
        }
    }

    pub fn of_vault(root: &Path) -> DailyPattern {
        let config = fileops::daily_notes_config(root);
        DailyPattern::new(
            config.folder.as_deref(),
            config.format.as_deref(),
            Locale::of_vault(root),
        )
    }

    /// Whether the note at the vault-relative `path` is the daily note of an existing date.
    pub fn matches(&self, path: &str) -> bool {
        let Some((re, parts)) = &self.name else {
            return false;
        };
        fits(self.folder.as_deref(), path, |name| {
            is_date(re, parts, name)
        })
    }
}

/// `folder` without outer slashes; `None` for the vault root.
pub(super) fn pattern_folder(folder: Option<&str>) -> Option<String> {
    folder
        .map(|f| f.trim_matches('/').to_string())
        .filter(|f| !f.is_empty())
}

/// Whether `is_name` holds for the path below `folder`, without its extension; without a folder,
/// for the path below any folder.
pub(super) fn fits(folder: Option<&str>, path: &str, is_name: impl Fn(&str) -> bool) -> bool {
    let Some((stem, _)) = path.rsplit_once('.') else {
        return false;
    };
    match folder {
        Some(folder) => stem
            .strip_prefix(folder)
            .and_then(|rest| rest.strip_prefix('/'))
            .is_some_and(is_name),
        None => std::iter::once(0)
            .chain(stem.match_indices('/').map(|(i, _)| i + 1))
            .any(|start| is_name(&stem[start..])),
    }
}

/// Appends the pattern of `format`: year, month and day are captured and listed in `parts`, with
/// `weeks` also the week and the years of a week. Other tokens match anything.
pub(super) fn push_pattern(
    source: &mut String,
    parts: &mut Vec<Part>,
    format: &str,
    locale: Locale,
    weeks: bool,
) {
    let mut rest = format;
    while !rest.is_empty() {
        let Some(t) = TOKENS.iter().find(|t| rest.starts_with(**t)) else {
            let c = rest.chars().next().unwrap();
            source.push_str(&regex::escape(&rest[..c.len_utf8()]));
            rest = &rest[c.len_utf8()..];
            continue;
        };
        let mut length = t.len();
        let mut capture = |source: &mut String, part: Part, pattern: &str| {
            parts.push(part);
            source.push('(');
            source.push_str(pattern);
            source.push(')');
        };
        match *t {
            "[" => match rest.find(']') {
                Some(end) => {
                    source.push_str(&regex::escape(&rest[1..end]));
                    length = end + 1;
                }
                None => source.push_str(&regex::escape("[")),
            },
            // `L` and `LL` are read like the formats they stand for.
            "L" => {
                let long = match locale {
                    Locale::En => "MM/DD/YYYY",
                    Locale::De => "DD.MM.YYYY",
                };
                push_pattern(source, parts, long, locale, weeks);
            }
            "LL" => {
                let long = match locale {
                    Locale::En => "MMMM D, YYYY",
                    Locale::De => "D. MMMM YYYY",
                };
                push_pattern(source, parts, long, locale, weeks);
            }
            "YYYY" => capture(source, Part::Year, "[0-9]{4}"),
            "YY" => capture(source, Part::ShortYear, "[0-9]{2}"),
            "MM" => capture(source, Part::Month, "[0-9]{2}"),
            "M" => capture(source, Part::Month, "[0-9]{1,2}"),
            "MMMM" => {
                let german: &[&str] = match locale {
                    Locale::En => &[],
                    Locale::De => &GERMAN_MONTHS,
                };
                let names = [&MONTHS[..], german].concat().join("|");
                capture(source, Part::MonthName, &names);
            }
            "MMM" => {
                let names = MONTHS.map(|m| &m[..3]).join("|");
                capture(source, Part::MonthName, &names);
            }
            "DD" => capture(source, Part::Day, "[0-9]{2}"),
            "D" => capture(source, Part::Day, "[0-9]{1,2}"),
            "Do" => {
                capture(source, Part::Day, "[0-9]{1,2}");
                source.push_str("(?:st|nd|rd|th)");
            }
            "gggg" | "GGGG" if weeks => capture(source, Part::Year, "[0-9]{4}"),
            "gg" | "GG" if weeks => capture(source, Part::ShortYear, "[0-9]{2}"),
            "ww" | "WW" if weeks => capture(source, Part::Week, "[0-9]{2}"),
            "w" | "W" if weeks => capture(source, Part::Week, "[0-9]{1,2}"),
            "wo" | "Wo" if weeks => {
                capture(source, Part::Week, "[0-9]{1,2}");
                source.push_str("(?:st|nd|rd|th|\\.)");
            }
            _ => source.push_str("[^/]+?"),
        }
        rest = &rest[length..];
    }
}

/// Whether `name` matches and names a day of the calendar.
fn is_date(re: &Regex, parts: &[Part], name: &str) -> bool {
    let Some(found) = re.captures(name) else {
        return false;
    };
    let (mut year, mut month, mut day) = (0, 0, 0);
    for (part, value) in parts.iter().zip(found.iter().skip(1).flatten()) {
        let value = value.as_str();
        let number = || value.parse::<u32>().unwrap_or(0);
        match part {
            Part::Year => year = number() as i32,
            Part::ShortYear => year = 2000 + number() as i32,
            Part::Month => month = number(),
            Part::MonthName => {
                let index = MONTHS
                    .iter()
                    .position(|m| m.starts_with(value))
                    .or_else(|| GERMAN_MONTHS.iter().position(|m| *m == value));
                month = index.map_or(0, |i| i as u32 + 1);
            }
            Part::Day => day = number(),
            Part::Week => {}
        }
    }
    NaiveDate::from_ymd_opt(year, month, day).is_some()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_daily_note_is_named_in_its_format_below_its_folder() {
        for (folder, format, locale, path, daily) in [
            (None, None, Locale::En, "2026-12-19.md", true),
            (None, None, Locale::En, "Journal/2026-12-19.md", true),
            (None, None, Locale::En, "2026-02-30.md", false),
            (None, None, Locale::En, "Meeting 2026-12-19.md", false),
            (None, Some("DD.MM.YYYY"), Locale::En, "19.12.2026.md", true),
            (None, Some("DD.MM.YYYY"), Locale::En, "2026-12-19.md", false),
            (None, Some("DD.MM.YYYY"), Locale::En, "19x12x2026.md", false),
            (
                Some("Journal"),
                None,
                Locale::En,
                "Journal/2026-12-19.md",
                true,
            ),
            (Some("Journal"), None, Locale::En, "2026-12-19.md", false),
            (
                Some("Journal"),
                None,
                Locale::En,
                "Journal2/2026-12-19.md",
                false,
            ),
            (
                Some("J"),
                Some("YYYY/MM/YYYY-MM-DD dddd"),
                Locale::En,
                "J/2026/12/2026-12-19 Saturday.md",
                true,
            ),
            (
                Some("J"),
                Some("YYYY/MM/YYYY-MM-DD dddd"),
                Locale::En,
                "J/2026-12-19 Saturday.md",
                false,
            ),
            (
                None,
                Some("MMMM Do, YY"),
                Locale::En,
                "December 19th, 26.md",
                true,
            ),
            (None, Some("D MMM YYYY"), Locale::En, "9 Dec 2026.md", true),
            (None, Some("LL"), Locale::De, "19. Dezember 2026.md", true),
            (None, Some("L"), Locale::De, "19.12.2026.md", true),
            (
                None,
                Some("[Day] YYYY-MM-DD"),
                Locale::En,
                "Day 2026-12-19.md",
                true,
            ),
            (None, Some("gggg-[W]ww"), Locale::En, "2026-W51.md", false),
        ] {
            let pattern = DailyPattern::new(folder, format, locale);
            assert_eq!(pattern.matches(path), daily, "{folder:?} {format:?} {path}");
        }
    }
}
