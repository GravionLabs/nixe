//! Dates in the format of Moment.js, as in `src/app/core/templates/template-core.ts`: for the daily
//! note and the formulas of a base. Builds on every platform.

use std::path::Path;

use chrono::{DateTime, Datelike, Days, FixedOffset, Timelike};

use crate::vault::config::Config;

mod daily_pattern;
mod period;
mod period_pattern;
#[cfg(desktop)]
pub use period::midnight;
pub use period::Period;
pub use period_pattern::DatedNotes;

/// The locale of the locale tokens (`gggg`, `ww`, `e`, `L`, `LL`, `LT`): the `language` key of the
/// vault. Names of days and months are English in every other token.
#[derive(Debug, Default, Clone, Copy, PartialEq, Eq)]
pub enum Locale {
    #[default]
    En,
    De,
}

impl Locale {
    /// German for `de` and `de-…`, else English.
    pub fn of_language(language: Option<&str>) -> Locale {
        match language.and_then(|l| l.split(['-', '_']).next()) {
            Some(l) if l.eq_ignore_ascii_case("de") => Locale::De,
            _ => Locale::En,
        }
    }

    pub fn of_vault(root: &Path) -> Locale {
        Locale::of_language(Config::load(root).language().as_deref())
    }
}

/// What a formula of a base takes from outside: the current time and the locale of `format()`.
#[derive(Debug, Clone, Copy)]
pub struct Now {
    /// Milliseconds since the Unix epoch.
    pub millis: i64,
    pub locale: Locale,
}

/// English.
impl From<i64> for Now {
    fn from(millis: i64) -> Now {
        Now {
            millis,
            locale: Locale::En,
        }
    }
}

const MONTHS: [&str; 12] = [
    "January",
    "February",
    "March",
    "April",
    "May",
    "June",
    "July",
    "August",
    "September",
    "October",
    "November",
    "December",
];
const GERMAN_MONTHS: [&str; 12] = [
    "Januar",
    "Februar",
    "März",
    "April",
    "Mai",
    "Juni",
    "Juli",
    "August",
    "September",
    "Oktober",
    "November",
    "Dezember",
];
const DAYS: [&str; 7] = [
    "Sunday",
    "Monday",
    "Tuesday",
    "Wednesday",
    "Thursday",
    "Friday",
    "Saturday",
];

/// Moment tokens, longest first so that `YYYY` wins over `YY`. `LLLL`, `LLL` and `LTS` stay as
/// they are: they are listed so that they are not read as `LL` or `LT` and more.
const TOKENS: [&str; 58] = [
    "YYYY", "GGGG", "gggg", "DDDD", "DDDo", "MMMM", "dddd", "LLLL", "SSS", "LLL", "LTS", "YY",
    "GG", "gg", "MMM", "DDD", "ddd", "Mo", "MM", "Do", "DD", "dd", "do", "Qo", "Wo", "WW", "wo",
    "ww", "LL", "LT", "HH", "hh", "kk", "mm", "ss", "SS", "ZZ", "Q", "M", "D", "d", "E", "e", "W",
    "w", "L", "H", "h", "k", "m", "s", "S", "A", "a", "Z", "X", "x", "[",
];

/// The date format of a template or a daily note that names none.
pub const DEFAULT_FORMAT: &str = "YYYY-MM-DD";
const DEFAULT_TIME_FORMAT: &str = "HH:mm";

/// Replaces `{{title}}`, `{{date}}`, `{{time}}`, `{{date:FORMAT}}` and `{{time:FORMAT}}`; other
/// `{{…}}` text stays.
pub fn expand_template(
    text: &str,
    title: &str,
    now: &DateTime<FixedOffset>,
    locale: Locale,
) -> String {
    let mut out = String::new();
    let mut rest = text;
    while let Some(start) = rest.find("{{") {
        out.push_str(&rest[..start]);
        let after = &rest[start + 2..];
        let Some(end) = after.find("}}") else {
            out.push_str(&rest[start..]);
            return out;
        };
        let inner = &after[..end];
        let (name, format) = match inner.split_once(':') {
            Some((n, f)) => (n.trim(), Some(f.trim())),
            None => (inner.trim(), None),
        };
        let replacement = match name {
            "title" if format.is_none() => Some(title.to_string()),
            "date" | "time" => {
                let fallback = if name == "date" {
                    DEFAULT_FORMAT
                } else {
                    DEFAULT_TIME_FORMAT
                };
                Some(format_moment(
                    now,
                    format.filter(|f| !f.is_empty()).unwrap_or(fallback),
                    locale,
                ))
            }
            _ => None,
        };
        match replacement {
            Some(r) => out.push_str(&r),
            None => out.push_str(&rest[start..start + 2 + end + 2]),
        }
        rest = &after[end + 2..];
    }
    out.push_str(rest);
    out
}

fn ordinal(n: u32) -> String {
    let suffix = match (n % 100, n % 10) {
        (11..=13, _) => "th",
        (_, 1) => "st",
        (_, 2) => "nd",
        (_, 3) => "rd",
        _ => "th",
    };
    format!("{n}{suffix}")
}

fn offset(d: &DateTime<FixedOffset>, colon: bool) -> String {
    let minutes = d.offset().local_minus_utc() / 60;
    let sign = if minutes >= 0 { '+' } else { '-' };
    let (h, m) = (minutes.abs() / 60, minutes.abs() % 60);
    if colon {
        format!("{sign}{h:02}:{m:02}")
    } else {
        format!("{sign}{h:02}{m:02}")
    }
}

/// The week-year and week of the locale: ISO 8601 in German; in English a week starts on Sunday
/// and week 1 holds 1 January.
fn locale_week(d: &DateTime<FixedOffset>, locale: Locale) -> (i32, u32) {
    match locale {
        Locale::De => (d.iso_week().year(), d.iso_week().week()),
        Locale::En => {
            let date = d.date_naive();
            let to_saturday = Days::new(u64::from(6 - date.weekday().num_days_from_sunday()));
            // The last week of the last year `chrono` knows stays in its year.
            let saturday = date.checked_add_days(to_saturday).unwrap_or(date);
            (saturday.year(), saturday.ordinal0() / 7 + 1)
        }
    }
}

/// `LL`: the date with the name of the month.
fn long_date(d: &DateTime<FixedOffset>, locale: Locale) -> String {
    let (day, month, year) = (d.day(), d.month0() as usize, d.year());
    match locale {
        Locale::En => format!("{} {day}, {year:04}", MONTHS[month]),
        Locale::De => format!("{day}. {} {year:04}", GERMAN_MONTHS[month]),
    }
}

fn token(t: &str, d: &DateTime<FixedOffset>, locale: Locale) -> String {
    let hour = d.hour();
    let weekday = d.weekday();
    let day_name = DAYS[weekday.num_days_from_sunday() as usize];
    let month_name = MONTHS[d.month0() as usize];
    let ms = d.timestamp_subsec_millis();
    match t {
        "YYYY" => format!("{:04}", d.year()),
        "YY" => format!("{:02}", d.year().rem_euclid(100)),
        "GGGG" => format!("{:04}", d.iso_week().year()),
        "GG" => format!("{:02}", d.iso_week().year().rem_euclid(100)),
        "gggg" => format!("{:04}", locale_week(d, locale).0),
        "gg" => format!("{:02}", locale_week(d, locale).0.rem_euclid(100)),
        "ww" => format!("{:02}", locale_week(d, locale).1),
        "w" => locale_week(d, locale).1.to_string(),
        "wo" => match locale {
            Locale::En => ordinal(locale_week(d, locale).1),
            Locale::De => format!("{}.", locale_week(d, locale).1),
        },
        "e" => match locale {
            Locale::En => weekday.num_days_from_sunday().to_string(),
            Locale::De => weekday.num_days_from_monday().to_string(),
        },
        "L" => match locale {
            Locale::En => format!("{:02}/{:02}/{:04}", d.month(), d.day(), d.year()),
            Locale::De => format!("{:02}.{:02}.{:04}", d.day(), d.month(), d.year()),
        },
        "LL" => long_date(d, locale),
        "LT" => format_moment(
            d,
            match locale {
                Locale::En => "h:mm A",
                Locale::De => DEFAULT_TIME_FORMAT,
            },
            locale,
        ),
        "Q" => (d.month0() / 3 + 1).to_string(),
        "Qo" => ordinal(d.month0() / 3 + 1),
        "MMMM" => month_name.to_string(),
        "MMM" => month_name[..3].to_string(),
        "MM" => format!("{:02}", d.month()),
        "Mo" => ordinal(d.month()),
        "M" => d.month().to_string(),
        "DDDD" => format!("{:03}", d.ordinal()),
        "DDD" => d.ordinal().to_string(),
        "DDDo" => ordinal(d.ordinal()),
        "DD" => format!("{:02}", d.day()),
        "Do" => ordinal(d.day()),
        "D" => d.day().to_string(),
        "dddd" => day_name.to_string(),
        "ddd" => day_name[..3].to_string(),
        "dd" => day_name[..2].to_string(),
        "d" => weekday.num_days_from_sunday().to_string(),
        "do" => ordinal(weekday.num_days_from_sunday()),
        "E" => weekday.number_from_monday().to_string(),
        "WW" => format!("{:02}", d.iso_week().week()),
        "W" => d.iso_week().week().to_string(),
        "Wo" => ordinal(d.iso_week().week()),
        "HH" => format!("{hour:02}"),
        "H" => hour.to_string(),
        "hh" => format!(
            "{:02}",
            if hour.is_multiple_of(12) {
                12
            } else {
                hour % 12
            }
        ),
        "h" => (if hour.is_multiple_of(12) {
            12
        } else {
            hour % 12
        })
        .to_string(),
        "kk" => format!("{:02}", if hour == 0 { 24 } else { hour }),
        "k" => (if hour == 0 { 24 } else { hour }).to_string(),
        "mm" => format!("{:02}", d.minute()),
        "m" => d.minute().to_string(),
        "ss" => format!("{:02}", d.second()),
        "s" => d.second().to_string(),
        "SSS" => format!("{ms:03}"),
        "SS" => format!("{:02}", ms / 10),
        "S" => (ms / 100).to_string(),
        "A" => (if hour < 12 { "AM" } else { "PM" }).to_string(),
        "a" => (if hour < 12 { "am" } else { "pm" }).to_string(),
        "ZZ" => offset(d, false),
        "Z" => offset(d, true),
        "X" => d.timestamp().to_string(),
        "x" => d.timestamp_millis().to_string(),
        _ => t.to_string(),
    }
}

/// A part of a date format.
enum Piece<'a> {
    /// One of [`TOKENS`].
    Token(&'a str),
    /// Text that stays as it is, without its `[brackets]`.
    Text(&'a str),
}

/// The parts of `format` in their order.
fn pieces(format: &str) -> impl Iterator<Item = Piece<'_>> {
    let mut rest = format;
    std::iter::from_fn(move || {
        let first = rest.chars().next()?;
        let token = TOKENS.iter().find(|t| rest.starts_with(**t));
        let (piece, length) = match (token, rest.find(']')) {
            (Some(&"["), Some(end)) => (Piece::Text(&rest[1..end]), end + 1),
            (Some(&"["), None) | (None, _) => {
                let length = first.len_utf8();
                (Piece::Text(&rest[..length]), length)
            }
            (Some(t), _) => (Piece::Token(&rest[..t.len()]), t.len()),
        };
        rest = &rest[length..];
        Some(piece)
    })
}

/// Formats a date with Moment.js tokens (English names; the locale tokens follow `locale`); text in
/// `[brackets]` stays as it is.
pub fn format_moment(date: &DateTime<FixedOffset>, format: &str, locale: Locale) -> String {
    pieces(format)
        .map(|piece| match piece {
            Piece::Token(t) => token(t, date, locale),
            Piece::Text(text) => text.to_string(),
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_dir::TestDir;

    #[test]
    fn german_is_de_and_its_regions_only() {
        for (language, locale) in [
            (Some("de"), Locale::De),
            (Some("de-CH"), Locale::De),
            (Some("DE"), Locale::De),
            (Some("en"), Locale::En),
            (Some("fr"), Locale::En),
            (Some("den"), Locale::En),
            (None, Locale::En),
        ] {
            assert_eq!(Locale::of_language(language), locale, "{language:?}");
        }
    }

    #[test]
    fn format_of_a_base_takes_the_locale() {
        let dir = TestDir::new("nixe-moment-");
        let vault = dir.join("vault");
        std::fs::create_dir_all(&vault).unwrap();
        std::fs::write(vault.join("Done.md"), "---\ndue: 2026-06-10\n---\n").unwrap();
        let mut conn = crate::index::open(&dir.join("index.sqlite")).unwrap();
        crate::index::scan(&mut conn, &vault, |_| {}).unwrap();
        let source = serde_json::json!({
            "formulas": { "x": "due.format(\"gggg-[W]ww e LL\")" },
            "views": [{ "type": "table", "order": ["formula.x"] }],
        })
        .to_string();
        for (locale, wanted) in [
            (Locale::En, "2026-W24 3 June 10, 2026"),
            (Locale::De, "2026-W24 2 10. Juni 2026"),
        ] {
            let now = Now { millis: 0, locale };
            let result = crate::bases::query(&conn, &source, None, None, None, now).unwrap();
            let result = serde_json::to_value(result).unwrap();
            let cell = &result["rows"][0]["cells"][0];
            assert_eq!(cell["value"], wanted, "{locale:?}");
        }
    }
}
