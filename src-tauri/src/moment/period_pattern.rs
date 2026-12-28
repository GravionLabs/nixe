//! Which notes are dated: daily notes, and weekly and monthly notes, which are named after the
//! first day of their period.

use std::path::Path;

use chrono::{Datelike, Days, NaiveDate};
use regex::Regex;

use super::daily_pattern::{fits, pattern_folder, push_pattern, DailyPattern, Part};
use super::period::{midnight, Period};
use super::{format_moment, Locale, GERMAN_MONTHS, MONTHS};
use crate::vault::config::Config;

/// Which vault paths are daily, weekly or monthly notes.
#[derive(Debug)]
pub struct DatedNotes {
    daily: DailyPattern,
    weekly: PeriodPattern,
    monthly: PeriodPattern,
}

/// The default formats below any folder.
impl Default for DatedNotes {
    fn default() -> DatedNotes {
        DatedNotes {
            daily: DailyPattern::default(),
            weekly: PeriodPattern::new(Period::Week, None, None, Locale::En),
            monthly: PeriodPattern::new(Period::Month, None, None, Locale::En),
        }
    }
}

impl DatedNotes {
    pub fn of_vault(root: &Path) -> DatedNotes {
        let config = Config::load(root);
        let locale = Locale::of_language(config.language().as_deref());
        DatedNotes {
            daily: DailyPattern::of_vault(root),
            weekly: PeriodPattern::new(
                Period::Week,
                config.weekly_folder().as_deref(),
                config.weekly_format().as_deref(),
                locale,
            ),
            monthly: PeriodPattern::new(
                Period::Month,
                config.monthly_folder().as_deref(),
                config.monthly_format().as_deref(),
                locale,
            ),
        }
    }

    /// Whether the note at the vault-relative `path` is the note of an existing day, week or month.
    pub fn matches(&self, path: &str) -> bool {
        self.daily.matches(path) || self.weekly.matches(path) || self.monthly.matches(path)
    }
}

/// Which vault paths are the notes of the weeks or of the months: `folder/format.md`.
#[derive(Debug)]
struct PeriodPattern {
    period: Period,
    folder: Option<String>,
    format: String,
    locale: Locale,
    /// `None` when the format has no year and week or month to read.
    name: Option<(Regex, Vec<Part>)>,
}

impl PeriodPattern {
    fn new(
        period: Period,
        folder: Option<&str>,
        format: Option<&str>,
        locale: Locale,
    ) -> PeriodPattern {
        let format = format
            .unwrap_or_else(|| period.default_format())
            .trim_matches('/')
            .to_string();
        let mut source = String::from("^");
        let mut parts = Vec::new();
        push_pattern(&mut source, &mut parts, &format, locale, true);
        source.push('$');
        let has = |wanted: &[Part]| parts.iter().any(|p| wanted.contains(p));
        let numbered = match period {
            Period::Week => has(&[Part::Week]),
            Period::Month => has(&[Part::Month, Part::MonthName]),
        };
        let readable = numbered && has(&[Part::Year, Part::ShortYear]);
        PeriodPattern {
            period,
            folder: pattern_folder(folder),
            name: readable
                .then(|| Regex::new(&source).ok())
                .flatten()
                .map(|re| (re, parts)),
            format,
            locale,
        }
    }

    fn matches(&self, path: &str) -> bool {
        fits(self.folder.as_deref(), path, |name| self.is_name(name))
    }

    /// Whether `name` is the name of an existing period: its year and week or month are read, and
    /// the name of that period is made again and compared.
    fn is_name(&self, name: &str) -> bool {
        let Some((re, parts)) = &self.name else {
            return false;
        };
        let Some(found) = re.captures(name) else {
            return false;
        };
        let (mut year, mut number) = (0, 0);
        for (part, value) in parts.iter().zip(found.iter().skip(1).flatten()) {
            let value = value.as_str();
            let digits = || value.parse::<u32>().unwrap_or(0);
            match (part, self.period) {
                (Part::Year, _) => year = digits() as i32,
                (Part::ShortYear, _) => year = 2000 + digits() as i32,
                (Part::Week, Period::Week) | (Part::Month, Period::Month) => number = digits(),
                (Part::MonthName, Period::Month) => {
                    let index = MONTHS
                        .iter()
                        .position(|m| m.starts_with(value))
                        .or_else(|| GERMAN_MONTHS.iter().position(|m| *m == value));
                    number = index.map_or(0, |i| i as u32 + 1);
                }
                _ => {}
            }
        }
        // The year in the name may be that of a week, which differs from the calendar year at its
        // turn, so the neighbouring years are tried too.
        (year - 1..=year + 1)
            .flat_map(|y| self.days(y, number))
            .any(|day| self.is_name_of(day, name))
    }

    /// Days that may lie in the week or month `number` of `year`.
    fn days(&self, year: i32, number: u32) -> impl Iterator<Item = NaiveDate> {
        let days = match self.period {
            Period::Month => [NaiveDate::from_ymd_opt(year, number, 1), None],
            // Week 1 holds 1 January in English and 4 January by ISO 8601.
            Period::Week => [1, 4].map(|day| {
                let weeks = u64::from(number.checked_sub(1)?);
                NaiveDate::from_ymd_opt(year, 1, day)?.checked_add_days(Days::new(7 * weeks))
            }),
        };
        days.into_iter().flatten()
    }

    /// Whether the note of the period of `day` is named `name`.
    fn is_name_of(&self, day: NaiveDate, name: &str) -> bool {
        let first = self.period.first_day(day, &self.format, self.locale);
        let made = format_moment(&midnight(first), &self.format, self.locale);
        // A German vault may name a month in German where the format writes it in English.
        let month = first.month0() as usize;
        made == name
            || (self.locale == Locale::De
                && made.replace(MONTHS[month], GERMAN_MONTHS[month]) == name)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_dir::TestDir;

    #[test]
    fn a_weekly_note_is_named_after_an_existing_week() {
        use Locale::{De, En};
        for (folder, format, locale, path, weekly) in [
            (None, None, En, "2026-W05.md", true),
            (None, None, En, "Journal/2026-W05.md", true),
            (None, None, En, "2026-W60.md", false),
            (None, None, En, "2026-W00.md", false),
            (None, None, En, "2026-W5.md", false),
            (None, None, En, "2026-W05 Ideas.md", false),
            (None, None, En, "Ideas 2026-W05.md", false),
            // 2026 has 53 ISO weeks and 52 English ones; 2027 has 52 ISO weeks.
            (None, None, De, "2026-W53.md", true),
            (None, None, En, "2026-W53.md", false),
            (None, None, De, "2027-W53.md", false),
            (None, None, En, "2027-W01.md", true),
            // The English week 1 of 2027 starts on 27 December 2026.
            (None, Some("YYYY-[W]ww"), En, "2026-W01.md", true),
            (None, Some("GGGG-[W]WW"), En, "2026-W53.md", true),
            (None, Some("GGGG-[W]WW"), En, "2027-W53.md", false),
            (None, Some("GGGG-[W]ww"), En, "2023-W01.md", true),
            (None, Some("gg[w]w"), En, "26w5.md", true),
            (None, Some("wo [week] gggg"), En, "2nd week 2026.md", true),
            (None, Some("wo [Woche] gggg"), De, "2. Woche 2026.md", true),
            (None, Some("GGGG/[KW]WW"), De, "J/2026/KW05.md", true),
            (Some("W"), None, En, "W/2026-W05.md", true),
            (Some("W"), None, En, "2026-W05.md", false),
            (Some("W"), None, En, "W2/2026-W05.md", false),
            // The Monday of the week names the month.
            (None, Some("GGGG-MM [W]WW"), De, "2026-12 W53.md", true),
            (None, Some("GGGG-MM [W]WW"), De, "2026-11 W53.md", false),
        ] {
            let pattern = PeriodPattern::new(Period::Week, folder, format, locale);
            assert_eq!(
                pattern.matches(path),
                weekly,
                "{format:?} {locale:?} {path}"
            );
        }
    }

    #[test]
    fn a_monthly_note_is_named_after_an_existing_month() {
        use Locale::{De, En};
        for (folder, format, locale, path, monthly) in [
            (None, None, En, "2026-03.md", true),
            (None, None, En, "Journal/2026-12.md", true),
            (None, None, En, "2026-13.md", false),
            (None, None, En, "2026-00.md", false),
            (None, None, En, "2026-3.md", false),
            (None, None, En, "2026-03 Ideas.md", false),
            (None, Some("MMMM YYYY"), En, "March 2026.md", true),
            (None, Some("MMMM YYYY"), En, "März 2026.md", false),
            (None, Some("MMMM YYYY"), De, "März 2026.md", true),
            (None, Some("MMMM YYYY"), De, "March 2026.md", true),
            (None, Some("MMM YY"), En, "Mar 26.md", true),
            (None, Some("LL"), De, "1. März 2026.md", true),
            (None, Some("LL"), De, "2. März 2026.md", false),
            (None, Some("YYYY/MM"), En, "J/2026/03.md", true),
            (Some("M"), Some("YYYY/MMMM"), En, "M/2026/March.md", true),
            (Some("M"), Some("YYYY/MMMM"), En, "2026/March.md", false),
            // 1 January 2027 lies in the ISO year 2026.
            (None, Some("GGGG-MM"), En, "2026-01.md", true),
        ] {
            let pattern = PeriodPattern::new(Period::Month, folder, format, locale);
            assert_eq!(
                pattern.matches(path),
                monthly,
                "{format:?} {locale:?} {path}"
            );
        }
    }

    #[test]
    fn a_format_that_cannot_be_read_back_recognises_nothing() {
        for (period, format, path) in [
            (Period::Week, "[Week]", "Week.md"),
            (Period::Week, "[W]ww", "W05.md"),
            (Period::Week, "gggg", "2026.md"),
            (Period::Week, "[unclosed", "[unclosed.md"),
            (Period::Month, "YYYY", "2026.md"),
            (Period::Month, "MM", "03.md"),
            (Period::Month, "YYYY-[Q]Q", "2026-Q1.md"),
        ] {
            let pattern = PeriodPattern::new(period, None, Some(format), Locale::En);
            assert!(!pattern.matches(path), "{format} {path}");
        }
    }

    #[test]
    fn the_sections_of_the_vault_name_the_dated_notes() {
        let root = TestDir::new("nixe-dated-");
        std::fs::create_dir_all(root.join(".nixe")).unwrap();
        let config = r#"{"language":"de","folders":{"journal":"J"},
            "weekly":{"folder":"Weeks","format":"[KW]ww gggg"},"monthly":{"format":"MMMM YYYY"}}"#;
        std::fs::write(root.join(".nixe/config.json"), config).unwrap();
        let dated = DatedNotes::of_vault(&root);
        for (path, expected) in [
            ("Weeks/KW53 2026.md", true),
            ("J/KW53 2026.md", false),
            ("J/März 2026.md", true),
            ("März 2026.md", false),
            ("J/2026-03-04.md", true),
            ("J/2026-03.md", false),
        ] {
            assert_eq!(dated.matches(path), expected, "{path}");
        }
    }
}
