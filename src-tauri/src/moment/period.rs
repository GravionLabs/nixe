//! The first day of a week or a month: a note of a period is named after it (#2110).

use chrono::{DateTime, Datelike, Days, FixedOffset, NaiveDate, NaiveTime, Weekday};

use super::{pieces, Locale, Piece};

/// The tokens of the ISO week, which starts on Monday in every language.
const ISO_WEEK_TOKENS: [&str; 5] = ["GGGG", "GG", "WW", "W", "Wo"];

/// A span of days that has one note.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Period {
    Week,
    Month,
}

/// The moment a note is named after: the name depends on the day alone, so a token of the time or
/// the offset does not split a period.
pub fn midnight(first: NaiveDate) -> DateTime<FixedOffset> {
    first.and_time(NaiveTime::MIN).and_utc().fixed_offset()
}

impl Period {
    /// The format of a vault that names none.
    pub fn default_format(self) -> &'static str {
        match self {
            Period::Week => "gggg-[W]ww",
            Period::Month => "YYYY-MM",
        }
    }

    /// The first day of the period of `date`. A week starts on the day of `locale`; on Monday when
    /// `format` holds a token of the ISO week.
    pub fn first_day(self, date: NaiveDate, format: &str, locale: Locale) -> NaiveDate {
        let days = match self {
            Period::Month => date.day0(),
            Period::Week => {
                let iso = pieces(format)
                    .any(|piece| matches!(piece, Piece::Token(t) if ISO_WEEK_TOKENS.contains(&t)));
                let start = match locale {
                    Locale::En if !iso => Weekday::Sun,
                    _ => Weekday::Mon,
                };
                date.weekday().days_since(start)
            }
        };
        // Only the first week `chrono` knows has no first day.
        date.checked_sub_days(Days::new(u64::from(days)))
            .unwrap_or(date)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn day(text: &str) -> NaiveDate {
        text.parse().unwrap()
    }

    /// The table the app runs too (`period-core.spec.ts`).
    #[test]
    fn the_week_starts_on_the_day_of_the_language_or_of_the_iso_token() {
        let shared: serde_json::Value =
            serde_json::from_str(include_str!("../../tests/fixtures/periodic-notes.json")).unwrap();
        let cases = shared["weekStarts"].as_array().unwrap();
        assert!(!cases.is_empty());
        for case in cases {
            let text = |at: usize| case[at].as_str().unwrap();
            for (locale, expected) in [(Locale::En, text(2)), (Locale::De, text(3))] {
                assert_eq!(
                    Period::Week.first_day(day(text(0)), text(1), locale),
                    day(expected),
                    "{case} {locale:?}"
                );
            }
        }
    }

    #[test]
    fn the_month_starts_on_its_first_day() {
        for (date, expected) in [
            ("2026-12-31", "2026-12-01"),
            ("2027-01-01", "2027-01-01"),
            ("2028-02-29", "2028-02-01"),
        ] {
            for format in ["YYYY-MM", "GGGG-[W]WW"] {
                assert_eq!(
                    Period::Month.first_day(day(date), format, Locale::En),
                    day(expected),
                    "{date} {format}"
                );
            }
        }
    }
}
