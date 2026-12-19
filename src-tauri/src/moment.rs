//! Dates in the format of Moment.js, as in `src/app/core/templates/template-core.ts`: for the daily
//! note and the formulas of a base. Builds on every platform.

use chrono::{DateTime, Datelike, FixedOffset, Timelike};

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
const DAYS: [&str; 7] = [
    "Sunday",
    "Monday",
    "Tuesday",
    "Wednesday",
    "Thursday",
    "Friday",
    "Saturday",
];

/// Moment tokens, longest first so that `YYYY` wins over `YY`.
const TOKENS: [&str; 46] = [
    "YYYY", "GGGG", "DDDD", "DDDo", "MMMM", "dddd", "SSS", "YY", "GG", "MMM", "DDD", "ddd", "Mo",
    "MM", "Do", "DD", "dd", "do", "Qo", "Wo", "WW", "HH", "hh", "kk", "mm", "ss", "SS", "ZZ", "Q",
    "M", "D", "d", "E", "W", "H", "h", "k", "m", "s", "S", "A", "a", "Z", "X", "x", "[",
];

/// The date format of a template or a daily note that names none.
pub const DEFAULT_FORMAT: &str = "YYYY-MM-DD";
const DEFAULT_TIME_FORMAT: &str = "HH:mm";

/// Replaces `{{title}}`, `{{date}}`, `{{time}}`, `{{date:FORMAT}}` and `{{time:FORMAT}}`; other
/// `{{…}}` text stays.
pub fn expand_template(text: &str, title: &str, now: &DateTime<FixedOffset>) -> String {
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

fn token(t: &str, d: &DateTime<FixedOffset>) -> String {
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

/// Formats a date with Moment.js tokens (English); text in `[brackets]` stays as it is.
pub fn format_moment(date: &DateTime<FixedOffset>, format: &str) -> String {
    let mut out = String::new();
    let mut rest = format;
    while !rest.is_empty() {
        let Some(t) = TOKENS.iter().find(|t| rest.starts_with(**t)) else {
            let c = rest.chars().next().unwrap();
            out.push(c);
            rest = &rest[c.len_utf8()..];
            continue;
        };
        if *t == "[" {
            match rest.find(']') {
                Some(end) => {
                    out.push_str(&rest[1..end]);
                    rest = &rest[end + 1..];
                }
                None => {
                    out.push('[');
                    rest = &rest[1..];
                }
            }
        } else {
            out.push_str(&token(t, date));
            rest = &rest[t.len()..];
        }
    }
    out
}
