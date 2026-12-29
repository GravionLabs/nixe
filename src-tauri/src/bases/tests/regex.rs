//! Regular expressions in formulas and filters.

use super::super::regex::compile;
use super::*;

/// Every expression with its value for a note.
#[track_caller]
fn assert_gives(cases: &[(&str, serde_json::Value)]) {
    let (_dir, conn) = calendar();
    for (expression, wanted) in cases {
        assert_eq!(at_clock(&conn, expression).value, *wanted, "{expression}");
    }
}

/// Every pattern with its flags, a text and whether it matches.
#[track_caller]
fn assert_found(cases: &[(&str, &str, &str, bool)]) {
    for (source, flags, text, wanted) in cases {
        let found = compile(source, flags).unwrap().matches(text, &|_| Ok(()));
        assert_eq!(found, Ok(*wanted), "/{source}/{flags} in {text:?}");
    }
}

#[test]
fn matches_replace_and_split_take_a_pattern() {
    assert_gives(&[
        (r#"/abc/.matches("abcde")"#, json!(true)),
        (r#"/abd/.matches("abcde")"#, json!(false)),
        (r#""a:b:c:d".replace(/:/, "-")"#, json!("a-b:c:d")),
        (r#""a:b:c:d".replace(/:/g, "-")"#, json!("a-b-c-d")),
        (
            r#""John Smith".replace(/(\w+) (\w+)/, "$2, $1")"#,
            json!("Smith, John"),
        ),
        (r#""a,b,c,d".split(/,/, 3)"#, json!(["a", "b", "c"])),
        (r#""a, b;c".split(/[,;] */)"#, json!(["a", "b", "c"])),
        (r#""a,b".split(/,/, 0)"#, json!([])),
        // The text stays a text.
        (r#""a.b.c".replace(".", "$&")"#, json!("a$&b$&c")),
        (r#""a.b".split(".")"#, json!(["a", "b"])),
        // Inside a list function, and with values of the note.
        (
            "words.filter(/[ab]/.matches(value))",
            json!(["a", "b", "a"]),
        ),
        (
            r#"file.name.replace(/D(.)/, words.join("") + "$1")"#,
            json!("cabaone.md"),
        ),
        // A missing value has no value.
        ("/a/.matches(missing)", json!(null)),
        (r#"missing.replace(/a/, "b")"#, json!(null)),
        (r#""a".replace(/a/, missing)"#, json!(null)),
        ("missing.split(/a/)", json!(null)),
    ]);
}

#[test]
fn a_slash_starts_a_pattern_only_where_a_value_is_expected() {
    assert_gives(&[
        ("8 / 4 / 2", json!(1)),
        ("(2 + 4) / 2", json!(3)),
        ("[1, 2].length / 2", json!(1)),
        ("marks.length/5/1", json!(1)),
        ("note[\"marks\"].length / 5 / 1", json!(1)),
        (r#"!/a/.matches("b") && /b/.matches("b")"#, json!(true)),
        (r#"4 / if(/a/.matches("a"), 2, 1)"#, json!(2)),
        (r#""a/b".replace(/\//, "-")"#, json!("a-b")),
        (r#""a/b".replace(/[/]/, "-")"#, json!("a-b")),
        (r#""a]/b".replace(/[\]/]+/, "-")"#, json!("a-b")),
        (r#""(\"x\")".replace(/["()]/g, "")"#, json!("x")),
    ]);
}

#[test]
fn a_replacement_means_what_it_means_in_javascript() {
    let ten = "/(a)(b)(c)(d)(e)(f)(g)(h)(i)(j)/";
    for (pattern, text, to, wanted) in [
        ("/(a)/", "a", "$1st", "ast"),
        ("/a/", "xay", "[$&]", "x[a]y"),
        ("/a/", "a", "$$1 $", "$1 $"),
        // A group the pattern does not have stays as it is written.
        ("/(a)/", "a", "$0 $2 $1", "$0 $2 a"),
        ("/(a)/", "a", "$12 $01", "a2 a"),
        (ten, "abcdefghij", "$10 $1", "j a"),
        ("/(a)|(b)/g", "ab", "<$1$2>", "<a><b>"),
        // Empty matches, also directly behind another one.
        ("/x*/g", "abc", "-", "-a-b-c-"),
        ("/a*/g", "bäaac", "-", "-b-ä--c-"),
        ("/$/", "a", "!", "a!"),
    ] {
        assert_gives(&[(
            &format!("\"{text}\".replace({pattern}, \"{to}\")"),
            json!(wanted),
        )]);
    }
}

#[test]
fn split_follows_javascript_with_groups_and_empty_matches() {
    assert_gives(&[
        (r#""a1b2c".split(/(\d)/)"#, json!(["a", "1", "b", "2", "c"])),
        (r#""a-b".split(/(x)?-/)"#, json!(["a", null, "b"])),
        (r#""aäb".split(/x*/)"#, json!(["a", "ä", "b"])),
        (r#"",a,".split(/,/)"#, json!(["", "a", ""])),
        (r#""".split(/,/)"#, json!([""])),
        (r#""".split(/x*/)"#, json!([])),
        (r#""a1b".split(/(\d)/, 2)"#, json!(["a", "1"])),
    ]);
}

#[test]
fn the_flags_change_the_search() {
    assert_found(&[
        ("ABC", "", "abc", false),
        ("ABC", "i", "abc", true),
        ("^b$", "", "a\nb", false),
        ("^b$", "m", "a\nb", true),
        ("^a$", "m", "a\r\nb", true),
        ("a$", "", "a\n", false),
        ("a.b", "", "a\nb", false),
        ("a.b", "", "a\rb", false),
        ("a.b", "s", "a\nb", true),
        (r"^\p{L}+$", "u", "Größe", true),
        ("a", "gimsu", "A", true),
    ]);
    for (flags, wanted) in [
        ("y", "unknown flag `y`"),
        ("gg", "`g` of a pattern is repeated"),
    ] {
        let error = compile("a", flags).unwrap_err();
        assert!(error.contains(wanted), "{error}");
    }
}

#[test]
fn classes_and_boundaries_are_those_of_ascii() {
    assert_found(&[
        (r"\d", "", "٣", false),
        (r"\D", "", "٣", true),
        (r"[\d]", "", "٣", false),
        (r"\w", "", "ä", false),
        (r"\w", "i", "ſ", false),
        (r"[^\w]", "", "ä", true),
        (r"[\W]", "", "ä", true),
        (r"\bb", "", "äb", true),
        (r"\Bb", "", "äb", false),
        (r"\Bb", "", "ab", true),
        (r"^\s$", "", "\u{feff}", true),
        (r"\s", "", "\u{85}", false),
    ]);
}

#[test]
fn escapes_and_classes_are_read_as_in_javascript() {
    assert_found(&[
        ("^[[]$", "", "[", true),
        ("^[a&&b]+$", "", "a&b", true),
        ("^[+--]$", "", ",", true),
        ("^[a~~b]+$", "", "~ab", true),
        (r"^[\w-.]+$", "", "a-.", true),
        ("[]", "", "a", false),
        ("^[^]$", "", "\n", true),
        (r"^[\b]$", "", "\u{8}", true),
        (r"\<a\>", "", "<a>", true),
        (r"^\x41\u0042\u{43}$", "", "ABC", true),
        (r"^\uD83D\uDE00$", "", "😀", true),
        (r"^\cA\0\t$", "", "\u{1}\0\t", true),
        ("^a{,2}$", "", "a{,2}", true),
        ("^{}]$", "", "{}]", true),
        ("^a{2,3}$", "", "aa", true),
        ("^(?<year>a)(?:b)#  c$", "", "ab#  c", true),
    ]);
}

#[test]
fn what_a_pattern_cannot_hold_is_named() {
    for (source, flags, wanted) in [
        ("a(?=b)", "", "look-ahead `(?=` is not supported"),
        ("a(?!b)", "", "look-ahead `(?!` is not supported"),
        ("(?<=a)b", "", "look-behind `(?<=` is not supported"),
        ("(?<!a)b", "", "look-behind `(?<!` is not supported"),
        (
            r"(a)\1",
            "",
            r"the reference `\1` to a group is not supported",
        ),
        (
            r"(?<n>a)\k<n>",
            "",
            r"the reference `\k` to a group is not supported",
        ),
        ("(?i:a)", "", "the group `(?i` is not supported"),
        ("(a", "", "invalid pattern: unclosed group"),
        ("a)", "", "invalid pattern: unopened group"),
        ("*a", "", "nothing to repeat before `*`"),
        ("a**", "", "nothing to repeat before `*`"),
        ("a+{2}", "", "nothing to repeat before `{2}`"),
        ("(|+)", "", "nothing to repeat before `+`"),
        ("a{3,2}", "", "invalid pattern"),
        ("[b-a]", "", "the range `b-a` is out of order"),
        ("[a", "", "a class is not closed"),
        (r"\xg0", "", r"`\x` needs"),
        (r"\uD83D", "", r"`\u` needs"),
        (r"\p{L}", "", "needs the flag `u`"),
        (r"\p{Nope}", "u", "invalid pattern"),
        (r"\a", "u", r"unknown escape `\a`"),
        ("a}", "u", "`}` needs a"),
        ("", "", "the pattern is empty"),
    ] {
        let error = compile(source, flags).unwrap_err();
        assert!(error.contains(wanted), "/{source}/{flags}: {error}");
        assert!(!error.contains('\n'), "{error}");
    }
}

#[test]
fn an_error_of_a_pattern_is_the_error_of_the_formula_or_filter() {
    let (_dir, conn) = calendar();
    let place = "can only be used as `/a/.matches(text)`, `text.replace(/a/, …)` or";
    for (expression, wanted) in [
        (
            "/a(?=b)/.matches(file.name)",
            "look-ahead `(?=` is not supported",
        ),
        ("/(/.matches(file.name)", "invalid pattern: unclosed group"),
        ("/a/x.matches(file.name)", "unknown flag `x`"),
        ("/a", "a pattern is not closed"),
        ("/[/]", "a pattern is not closed"),
        ("/a/", place),
        ("file.name.contains(/a/)", place),
        ("file.name.replace(\"a\", /a/)", place),
        ("[/a/]", place),
        ("/a/ == /a/", place),
        ("/a/.lower()", place),
        (
            "file.name.matches(\"a\")",
            "`matches` is a function of a pattern",
        ),
        ("/a/.matches()", "`matches` needs exactly 1 argument"),
        (
            "file.name.replace(/a/)",
            "`replace` needs exactly 2 arguments",
        ),
        (
            "file.name.split(/a/, 1, 2)",
            "`split` needs 1 to 2 arguments",
        ),
        ("/a/.matches(1)", "`matches` takes a text, found a number"),
        (
            "file.name.replace(/a/, 1)",
            "`replace` takes a text, found a number",
        ),
        (
            "marks.replace(/a/, \"b\")",
            "`replace` is not available on a list",
        ),
        ("marks.split(/a/)", "`split` is not available on a list"),
        (
            "file.name.split(/a/, -1)",
            "`split` takes a limit of 0 or more",
        ),
    ] {
        let shown = at_clock(&conn, expression);
        assert_eq!(shown.kind.as_deref(), Some("error"), "{expression}");
        let message = shown.value.as_str().unwrap().to_string();
        assert!(message.contains(wanted), "{expression}: {message}");
        let error = query_now(&conn, &filtered(expression), None).unwrap_err();
        assert!(error.contains(wanted), "{expression}: {error}");
        assert!(error.contains(&format!("in `{expression}`")), "{error}");
    }
}

#[test]
fn a_pattern_filters_rows_and_a_formula_in_it_is_found() {
    let (_dir, conn) = calendar();
    assert_eq!(
        paths(&conn, &filtered("/^(done|open)/i.matches(file.name)")),
        ["Done.md", "Open.md"]
    );
    let source = json!({
        "formulas": { "a": "/x/.matches(formula.b)", "b": "\"x\".replace(/x/, formula.a)" },
        "views": [{ "type": "table", "order": ["formula.a"] }],
    });
    let result = query_now(&conn, &source.to_string(), None).unwrap();
    let message = result.rows[0].cells[0].value.as_str().unwrap();
    assert!(
        message.contains("form a cycle: `a` → `b` → `a`"),
        "{message}"
    );
}

#[test]
fn a_pattern_a_text_and_a_result_have_a_limit() {
    let free: super::super::regex::Charge = &|_| Ok(());
    assert!(compile(&"a".repeat(1000), "").is_ok());
    let error = compile(&"a".repeat(1001), "").unwrap_err();
    assert_eq!(error, "a pattern has at most 1000 bytes, found 1001");
    for large in ["a{100000}", "(((a{100}){100}){100})", r"(\p{L}{100}){100}"] {
        assert_eq!(compile(large, "u").unwrap_err(), "the pattern is too large");
    }
    let a = compile("a", "g").unwrap();
    assert_eq!(a.matches(&"b".repeat(100_000), free), Ok(false));
    let long = "a".repeat(100_001);
    let error = "a pattern searches at most 100000 bytes of text, found 100001";
    assert_eq!(a.matches(&long, free).unwrap_err(), error);
    assert_eq!(a.replace(&long, "", free).unwrap_err(), error);
    assert_eq!(a.split(&long, 1, free).unwrap_err(), error);
    let error = a.replace(&"a".repeat(1000), &"b".repeat(1000), free);
    assert_eq!(error.unwrap_err(), "the value is too large");
}

#[test]
fn patterns_that_explode_elsewhere_end_with_a_result() {
    let long = format!("{}!", "a".repeat(99_999));
    assert_found(&[
        ("(a+)+$", "", &long, false),
        ("(x+x+)+y", "", &"x".repeat(100_000), false),
        ("(a|aa)+$", "", &long, false),
    ]);
}

const TOO_LONG: &str = "the regular expressions take too long";

/// A text of `size` bytes in a formula.
fn repeated(text: &str, size: usize) -> String {
    format!("\"{text}\".repeat({})", size / text.len())
}

#[test]
fn a_searched_text_counts_as_work_of_the_query() {
    let (_dir, conn) = calendar();
    let text = repeated("ab", 100_000);
    // 500 searches of 100 000 bytes are more than the query may do, 100 are not.
    let searches = |count: usize| {
        let formulas: serde_json::Map<String, serde_json::Value> = (0..count)
            .map(|i| (format!("f{i}"), json!(format!("/c/.matches({text})"))))
            .chain([
                ("late".into(), json!("/a/.matches(\"a\")")),
                ("other".into(), json!("1 + 1")),
            ])
            .collect();
        let mut order: Vec<String> = (0..count).map(|i| format!("formula.f{i}")).collect();
        order.extend(["formula.late".into(), "formula.other".into()]);
        let source = json!({ "formulas": formulas, "filters": "file.name == \"Done.md\"",
            "views": [{ "type": "table", "order": order }] });
        let result = query_now(&conn, &source.to_string(), None).unwrap();
        result.rows.into_iter().next().unwrap().cells
    };
    assert!(searches(100)
        .iter()
        .all(|c| c.kind.as_deref() != Some("error")));
    let cells = searches(500);
    assert_eq!(cells[0], cell("checkbox", json!(false)));
    // Every further pattern fails, the rest is still shown.
    assert_eq!(cells[499], cell("error", json!(TOO_LONG)));
    assert_eq!(cells[500], cell("error", json!(TOO_LONG)));
    assert_eq!(cells[501], cell("number", json!(2)));
}

#[test]
fn many_matches_and_large_patterns_count_more() {
    let used = |source: &str, text: &str| {
        let work = std::cell::Cell::new(0);
        let charge = |units: usize| {
            work.set(work.get() + units);
            Ok(())
        };
        let pattern = compile(source, "gu").unwrap();
        pattern.replace(text, "", &charge).unwrap();
        work.get()
    };
    // Each search may read the rest of the text again.
    assert!(used("a", &"b".repeat(10_000)) < 11_000);
    assert!(used("a", &"a".repeat(1000)) > 499_000);
    // The larger the pattern, the more a byte counts.
    let text = "b".repeat(1000);
    let sizes = ["c", "[ab]{100}c", "[ab]{400}c", "[ab]{4000}c"].map(|p| used(p, &text));
    assert!(sizes.is_sorted_by(|a, b| a < b), "{sizes:?}");
    assert!(sizes[3] > 100_000, "{sizes:?}");
    let (_dir, conn) = calendar();
    let all = format!("{}.replace(/a/g, \"\")", repeated("a", 100_000));
    assert_eq!(at_clock(&conn, &all), cell("error", json!(TOO_LONG)));
}

#[test]
fn a_short_match_with_an_optional_long_tail_counts_the_rest_of_the_text() {
    let (_dir, conn) = calendar();
    // Every search reads to the end for the `z`, and then matches one character.
    let pattern = "/[ab](?:[ab]*a[ab]{400}z)?/g";
    for call in [
        format!("replace({pattern}, \"\")"),
        format!("split({pattern})"),
    ] {
        let expression = format!("{}.{call}", repeated("b", 8000));
        assert_eq!(
            at_clock(&conn, &expression),
            cell("error", json!(TOO_LONG)),
            "{call}"
        );
        // The values of a usual note are far from the limit.
        let expression = format!("{}.{call}", repeated("b", 100));
        let kind = at_clock(&conn, &expression).kind;
        assert_ne!(kind.as_deref(), Some("error"), "{call}");
    }
}

#[test]
fn a_base_has_a_limit_of_patterns() {
    let (_dir, conn) = calendar();
    let base = |count: usize| {
        let formulas: serde_json::Map<String, serde_json::Value> = (0..count)
            .map(|i| (format!("f{i}"), json!("/a/.matches(\"a\")")))
            .collect();
        json!({ "formulas": formulas, "filters": "/D/.matches(file.name)",
            "views": [{ "type": "table" }] })
        .to_string()
    };
    assert_eq!(paths(&conn, &base(999)), ["Done.md"]);
    let error = query_now(&conn, &base(1000), None).unwrap_err();
    assert!(error.contains("too many regular expressions"), "{error}");
}
