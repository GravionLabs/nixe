//! Folding of letters with diacritics, for the search snippets and the order of base values.

use std::cmp::Ordering;

use unicode_normalization::char::decompose_canonical;
use unicode_normalization::UnicodeNormalization;

/// Whether `c` is a combining diacritical mark, as in decomposed (NFD) text.
fn is_mark(c: char) -> bool {
    ('\u{300}'..='\u{36f}').contains(&c)
}

/// One char as the FTS5 `unicode61` tokenizer of the search index compares it: lower-case, and a
/// Latin letter with one diacritic is its base letter (`remove_diacritics=1`, the default). `None`
/// for a combining mark, which the tokenizer drops. Single chars, so positions in a line stay known.
pub(crate) fn fold_match(c: char) -> Option<char> {
    // Every char of every line of a hit comes here; most are ASCII.
    if c.is_ascii() {
        return Some(c.to_ascii_lowercase());
    }
    if is_mark(c) {
        return None;
    }
    let mut parts = ['\0'; 2];
    let mut len = 0;
    decompose_canonical(c, |part| {
        if let Some(slot) = parts.get_mut(len) {
            *slot = part;
        }
        len += 1;
    });
    let base = match parts {
        [base, mark]
            if len == 2 && (base.is_ascii_alphabetic() || base == 'ſ') && is_mark(mark) =>
        {
            base
        }
        _ => c,
    };
    let mut lower = base.to_lowercase();
    Some(match (lower.next(), lower.next()) {
        // The long s folds to `s` in the tokenizer, though it is a lower-case letter already.
        (Some('ſ'), None) => 's',
        (Some(x), None) => x,
        _ => base,
    })
}

/// The text by its base letters, ignoring case: what umlauts and accents sort by.
fn base_letters(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut latin = false;
    for c in text.nfd() {
        // A skipped mark leaves `latin` set, so a second mark of the letter is skipped too.
        if latin && is_mark(c) {
            continue;
        }
        latin = c.is_ascii_alphabetic();
        if c == 'ß' || c == 'ẞ' {
            out.push_str("ss");
        } else {
            out.extend(c.to_lowercase());
        }
    }
    out
}

/// The alphabetical order of English and German (DIN 5007-1): `Ärger` sorts as `Arger`. Texts of
/// the same base letters are ordered without case, then as written.
pub(crate) fn collate(a: &str, b: &str) -> Ordering {
    base_letters(a)
        .cmp(&base_letters(b))
        .then_with(|| a.to_lowercase().cmp(&b.to_lowercase()))
        .then_with(|| a.cmp(b))
}

#[cfg(test)]
mod tests {
    use rusqlite::Connection;

    use super::*;

    #[test]
    fn matches_like_the_tokenizer_of_the_index() {
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch("CREATE VIRTUAL TABLE t USING fts5(body);")
            .unwrap();
        // Latin-1, Latin Extended A and B and Latin Extended Additional, and the marks.
        let letters = ('\u{c0}'..='\u{24f}')
            .chain('\u{1e00}'..='\u{1eff}')
            .filter(|c| c.is_alphabetic());
        for c in letters {
            let body = format!("q{c}q");
            conn.execute("DELETE FROM t", []).unwrap();
            conn.execute("INSERT INTO t(body) VALUES (?1)", [&body])
                .unwrap();
            for base in 'a'..='z' {
                let found: bool = conn
                    .query_row(
                        "SELECT EXISTS (SELECT 1 FROM t WHERE t MATCH ?1)",
                        [format!("\"q{base}q\"")],
                        |r| r.get(0),
                    )
                    .unwrap();
                assert_eq!(
                    fold_match(c) == Some(base),
                    found,
                    "U+{:04X} {c} as {base}",
                    u32::from(c)
                );
            }
        }
        assert_eq!(fold_match('\u{308}'), None);
    }

    #[test]
    fn collates_accents_with_their_base_letter() {
        let mut words = [
            "Zebra",
            "Über",
            "uber",
            "Öl",
            "Ärger",
            "Arger",
            "u\u{308}ber",
            "Maß",
            "Masz",
            "Ubz",
        ];
        words.sort_by(|a, b| collate(a, b));
        assert_eq!(
            words,
            [
                "Arger",
                "Ärger",
                "Maß",
                "Masz",
                "Öl",
                "uber",
                "u\u{308}ber",
                "Über",
                "Ubz",
                "Zebra"
            ]
        );
        assert_eq!(collate("", ""), Ordering::Equal);
        assert_eq!(collate("", "a"), Ordering::Less);
        // Two diacritics on one letter.
        assert_eq!(collate("ế", "f"), Ordering::Less);
    }
}
