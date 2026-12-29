//! `OR`, the leading minus and `file:` in the search query (#1946).

use rusqlite::Connection;

use super::query::Term;
use super::search::{matching_notes, parse_query, search, search_roots, Expr, Leaf, SearchRoot};
use super::tests::{run, setup, write, Vault};

fn vault(name: &str) -> (Vault, Connection) {
    let (root, mut conn) = setup(name);
    write(&root, "Apple.md", "apple pie #fruit/sweet");
    write(&root, "Banana.md", "banana bread #fruit");
    write(&root, "dir/Cherry.md", "cherry pie with apple juice");
    write(&root, "apple-dir/Date.md", "a date, or two");
    write(&root, "Über Äpfel.md", "nothing");
    run(&mut conn, &root);
    (root, conn)
}

fn paths(conn: &Connection, query: &str) -> Vec<String> {
    let mut paths: Vec<String> = search(conn, query)
        .unwrap()
        .into_iter()
        .map(|h| h.path)
        .collect();
    paths.sort();
    paths
}

/// The words and phrases `query` asks for, written as one `MATCH` expression.
pub(super) fn fts(query: &str) -> Option<String> {
    let Expr::All(parts) = parse_query(query) else {
        panic!("a query asks for all of its parts");
    };
    let groups: Vec<String> = parts
        .iter()
        .filter_map(|part| {
            let terms: Vec<&str> = part.terms().iter().map(|t| t.fts.as_str()).collect();
            match terms.as_slice() {
                [] => None,
                [one] => Some(one.to_string()),
                many => Some(format!("({})", many.join(" OR "))),
            }
        })
        .collect();
    let and = if groups.iter().any(|g| g.starts_with('(')) {
        " AND "
    } else {
        " "
    };
    (!groups.is_empty()).then(|| groups.join(and))
}

/// The words and phrases `query` highlights.
pub(super) fn terms(query: &str) -> Vec<String> {
    let q = parse_query(query);
    q.terms().iter().map(|t| t.highlight.clone()).collect()
}

#[test]
fn or_joins_the_two_terms_next_to_it() {
    assert_eq!(
        fts("a b OR c").as_deref(),
        Some(r#""a"* AND ("b"* OR "c"*)"#)
    );
    assert_eq!(
        fts(r#"a OR "b c" OR d e"#).as_deref(),
        Some(r#"("a"* OR "b c" OR "d"*) AND "e"*"#)
    );
    assert_eq!(terms("a OR b"), ["a", "b"]);
    let (_root, conn) = vault("q-or");
    assert_eq!(
        paths(&conn, "banana OR date"),
        ["Banana.md", "apple-dir/Date.md"]
    );
    assert_eq!(paths(&conn, "pie banana OR cherry"), ["dir/Cherry.md"]);
    assert_eq!(
        paths(&conn, r#""banana bread" OR "cherry pie""#),
        ["Banana.md", "dir/Cherry.md"]
    );
}

#[test]
fn or_is_a_plain_word_elsewhere() {
    for (query, expected) in [
        ("a or b", r#""a"* "or"* "b"*"#),
        (r#""a OR b""#, r#""a OR b""#),
        (r#"a "OR" b"#, r#""a"* "OR" "b"*"#),
        ("OR", r#""OR"*"#),
        ("OR b", r#""OR"* "b"*"#),
        ("a OR", r#""a"* "OR"*"#),
        ("a OR -b", r#""a"* "OR"*"#),
        ("-a OR b", r#""OR"* "b"*"#),
        ("a - OR b", r#""a"* "OR"* "b"*"#),
    ] {
        assert_eq!(fts(query).as_deref(), Some(expected), "{query}");
    }
}

#[test]
fn other_fts_syntax_is_not_interpreted() {
    for (query, expected) in [
        ("NEAR(c d)", r#""NEAR(c"* "d)"*"#),
        ("col:x", r#""col:x"*"#),
        ("a AND b", r#""a"* "AND"* "b"*"#),
        ("a NOT b", r#""a"* "NOT"* "b"*"#),
        ("f(x) b*", r#""f(x)"* "b*"*"#),
        ("a - b", r#""a"* "b"*"#),
    ] {
        assert_eq!(fts(query).as_deref(), Some(expected), "{query}");
    }
}

#[test]
fn no_input_breaks_the_match_expression() {
    let (_root, conn) = vault("q-junk");
    let parts = [
        "a", "OR", "-", "\"", "(", ")", "((", "-(", "()", "*", ":", "^", "+", "{", "}", "NEAR(",
        "NOT", "AND", "title:", "tag:", "file:", "\0", "\\", "'", ",", " ",
    ];
    for x in parts {
        for y in parts {
            for z in parts {
                for query in [
                    format!("{x}{y}{z}"),
                    format!("a {x} {y}{z}"),
                    format!("-{x}{y} a {z}"),
                ] {
                    let result = search(&conn, &query);
                    assert!(result.is_ok(), "{query:?}: {result:?}");
                }
            }
        }
    }
}

#[test]
fn a_minus_excludes() {
    let query = r#"pie -apple -"a phrase" -tag:#Fruit -path:dir/ -file:X -root:Wiki"#;
    let Expr::All(parts) = parse_query(query) else {
        panic!("a query asks for all of its parts");
    };
    let excluded: Vec<String> = parts
        .into_iter()
        .filter_map(|part| match part {
            Expr::Not(part) => match *part {
                Expr::Leaf(Leaf::Text(term)) => Some(term.fts),
                Expr::Leaf(leaf) => Some(format!("{leaf:?}")),
                _ => None,
            },
            _ => None,
        })
        .collect();
    assert_eq!(
        excluded,
        [
            r#""apple"*"#,
            r#""a phrase""#,
            r#"Tag("fruit")"#,
            r#"Path("dir/")"#,
            r#"File("x")"#,
            r#"Root("wiki")"#,
        ]
    );
    // An excluded term is not highlighted.
    assert_eq!(terms(query), ["pie"]);

    let (_root, conn) = vault("q-minus");
    assert_eq!(paths(&conn, "pie -cherry"), ["Apple.md"]);
    assert_eq!(paths(&conn, r#"pie -"apple juice""#), ["Apple.md"]);
    assert_eq!(paths(&conn, "pie -banana -cherry"), ["Apple.md"]);
    assert_eq!(paths(&conn, "pie -tag:#fruit"), ["dir/Cherry.md"]);
    assert_eq!(paths(&conn, "pie -path:dir/"), ["Apple.md"]);
    assert_eq!(paths(&conn, "tag:fruit -tag:fruit/sweet"), ["Banana.md"]);
}

#[test]
fn a_hit_does_not_highlight_an_excluded_term() {
    let (_root, conn) = vault("q-marks");
    let hits = search(&conn, "pie -banana").unwrap();
    assert!(hits
        .iter()
        .flat_map(|h| &h.snippets)
        .all(|s| !s.text.contains("\u{1}banana")));
    let hits = search(&conn, "apple OR banana -cherry").unwrap();
    let banana = hits.iter().find(|h| h.path == "Banana.md").unwrap();
    assert_eq!(banana.snippets[0].text, "\u{1}banana\u{2} bread #fruit");
}

#[test]
fn excluded_terms_alone_find_nothing() {
    let (_root, conn) = vault("q-only");
    let roots = [SearchRoot {
        name: "Notes",
        path: "/notes",
        conn: &conn,
    }];
    for query in [
        "-apple",
        "-tag:fruit -path:dir/",
        "-file:a",
        "-root:x",
        "* -apple",
    ] {
        assert!(search(&conn, query).unwrap().is_empty(), "{query}");
        assert!(search_roots(&roots, query).unwrap().is_empty(), "{query}");
        assert!(matching_notes(&roots, query).unwrap().is_empty(), "{query}");
    }
    assert!(search(&conn, "root:notes -apple").unwrap().is_empty());
    assert!(!search_roots(&roots, "root:notes -apple")
        .unwrap()
        .is_empty());
    assert!(search_roots(&roots, "apple -root:notes")
        .unwrap()
        .is_empty());
}

#[test]
fn file_keeps_the_notes_by_their_file_name() {
    let (_root, conn) = vault("q-file");
    // The folder `apple-dir` is not part of the file name.
    assert_eq!(paths(&conn, "file:APPLE"), ["Apple.md"]);
    assert_eq!(paths(&conn, "file:ÄPFEL"), ["Über Äpfel.md"]);
    assert_eq!(paths(&conn, r#"file:"über ä""#), ["Über Äpfel.md"]);
    assert_eq!(paths(&conn, "pie file:err"), ["dir/Cherry.md"]);
    assert_eq!(paths(&conn, "pie -file:err"), ["Apple.md"]);
    assert!(paths(&conn, "pie file:banana").is_empty());
}

#[test]
fn the_limit_applies_after_the_file_filter() {
    let (root, mut conn) = setup("q-limit");
    for i in 0..60 {
        write(&root, &format!("a{i:02}.md"), "word");
    }
    write(&root, "zz.md", "word");
    run(&mut conn, &root);
    assert_eq!(paths(&conn, "word file:zz"), ["zz.md"]);
    assert_eq!(search(&conn, "word file:a").unwrap().len(), 50);
}

/// The order of the hits is pinned: the rank comes from one FTS5 statement over all terms.
#[test]
fn hits_keep_their_order() {
    let (root, mut conn) = setup("q-order");
    write(&root, "one.md", "a b d pie a b");
    write(&root, "two.md", "c a phrase here, e");
    write(&root, "three.md", "a phrase c d");
    write(&root, "four.md", "c c c filler filler filler");
    write(
        &root,
        "five.md",
        "a b filler filler filler filler filler filler e",
    );
    write(&root, "a b c.md", "nothing");
    write(&root, "d.md", "a phrase");
    write(&root, "six.md", "b c b c");
    run(&mut conn, &root);
    let order = |query: &str| -> Vec<String> {
        let hits = search(&conn, query).unwrap();
        hits.into_iter().map(|h| h.path).collect()
    };
    // A title hit comes first.
    assert_eq!(
        order("a b OR c"),
        ["a b c.md", "one.md", "three.md", "two.md", "five.md"]
    );
    assert_eq!(order(r#""a phrase" d -e"#), ["d.md", "three.md"]);
    assert_eq!(
        order("a"),
        ["a b c.md", "one.md", "d.md", "three.md", "two.md", "five.md"]
    );
}

/// FTS5 drops a phrase without a word beside other words, unless the query has an `OR`.
#[test]
fn a_phrase_without_a_word() {
    let (_root, conn) = vault("q-wordless");
    assert_eq!(paths(&conn, r#"banana "!!!""#), ["Banana.md"]);
    for query in [
        r#""!!!""#,
        r#""!!!" "?""#,
        r#""!!!" tag:fruit"#,
        r#"banana OR date "!!!""#,
    ] {
        assert!(paths(&conn, query).is_empty(), "{query}");
    }
}

/// The expression of today's syntax: the roots are alternatives, all else is asked together.
#[test]
fn parse_query_returns_an_expression() {
    let text = |word: &str| {
        Expr::Leaf(Leaf::Text(Term {
            fts: format!("\"{word}\"*"),
            highlight: word.into(),
            ignored: false,
        }))
    };
    let leaf = Expr::Leaf;
    let not = |part| Expr::Not(Box::new(part));
    assert_eq!(
        parse_query("a b OR c -d tag:T path:P/ file:F root:R root:S -root:U"),
        Expr::All(vec![
            Expr::Any(vec![
                leaf(Leaf::Root("r".into())),
                leaf(Leaf::Root("s".into())),
            ]),
            text("a"),
            Expr::Any(vec![text("b"), text("c")]),
            not(text("d")),
            leaf(Leaf::Tag("t".into())),
            leaf(Leaf::Path("P/".into())),
            leaf(Leaf::File("f".into())),
            not(leaf(Leaf::Root("u".into()))),
        ])
    );
    assert_eq!(parse_query("  "), Expr::All(Vec::new()));
}

#[test]
fn parentheses_group_and_nest() {
    let word = |w: &str| {
        Expr::Leaf(Leaf::Text(Term {
            fts: format!("\"{w}\"*"),
            highlight: w.into(),
            ignored: false,
        }))
    };
    let tag = |t: &str| Expr::Leaf(Leaf::Tag(t.into()));
    let not = |part| Expr::Not(Box::new(part));
    let (a, b, c, d) = (|| word("a"), || word("b"), || word("c"), || word("d"));
    let all = Expr::All;
    let any = Expr::Any;
    for (query, parts) in [
        ("(a OR b) c", vec![any(vec![a(), b()]), c()]),
        ("(a b) OR c", vec![any(vec![all(vec![a(), b()]), c()])]),
        (
            "((a OR b) c) OR d",
            vec![any(vec![all(vec![any(vec![a(), b()]), c()]), d()])],
        ),
        ("-(a b)", vec![not(all(vec![a(), b()]))]),
        ("-(a OR b)", vec![not(any(vec![a(), b()]))]),
        ("a b OR c", vec![a(), any(vec![b(), c()])]),
        ("tag:x OR tag:y", vec![any(vec![tag("x"), tag("y")])]),
        ("(a) OR tag:x", vec![any(vec![a(), tag("x")])]),
        ("a ()", vec![a()]),
        ("a -() (( ))", vec![a()]),
        ("(a OR b", vec![any(vec![a(), b()])]),
        ("a (b -", vec![a(), b()]),
    ] {
        assert_eq!(parse_query(query), Expr::All(parts), "{query}");
    }
}

#[test]
fn a_parenthesis_inside_a_term_is_text() {
    for (query, expected) in [
        ("f(x)", r#""f(x)"*"#),
        ("NEAR(c d)", r#""NEAR(c"* "d)"*"#),
        (r#""(a b)""#, r#""(a b)""#),
        ("(f(x) b)", r#""f(x)"* "b"*"#),
        ("(NEAR(c d)) e", r#""e"* "NEAR(c"* "d)"*"#),
        ("a)", r#""a)"*"#),
        ("(a OR) b", r#""b"* "a"* "OR"*"#),
        ("(OR b)", r#""OR"* "b"*"#),
        ("a OR ()", r#""a"* "OR"*"#),
        ("a OR -(b)", r#""a"* "OR"*"#),
        ("-(a) OR b", r#""OR"* "b"*"#),
    ] {
        let q = parse_query(query);
        let words: Vec<&str> = q.terms().iter().map(|t| t.fts.as_str()).collect();
        assert_eq!(words.join(" "), expected, "{query}");
    }
}

#[test]
fn many_parentheses_do_not_overflow_the_stack() {
    let (_root, conn) = vault("q-deep");
    for query in [
        format!("{}apple", "(".repeat(10_000)),
        format!("{}apple{}", "-(a ".repeat(10_000), ")".repeat(10_000)),
        "(a OR ".repeat(10_000),
    ] {
        assert!(search(&conn, &query).is_ok());
    }
    assert_eq!(
        paths(&conn, &format!("{}banana", "(".repeat(10_000))),
        ["Banana.md"]
    );
}

#[test]
fn a_query_satisfied_without_its_terms_finds_nothing() {
    let (_root, conn) = vault("q-negated");
    for query in ["-(apple pie)", "(-apple)", "apple OR (-banana)"] {
        assert!(paths(&conn, query).is_empty(), "{query}");
    }
    assert_eq!(terms("pie -(apple cherry)"), ["pie"]);
}

fn property(name: &str, value: Option<&str>) -> Expr {
    Expr::Leaf(Leaf::Property {
        name: name.to_string(),
        value: value.map(str::to_string),
    })
}

#[test]
fn a_bracket_at_the_start_of_a_term_filters_by_a_property() {
    for (query, expected) in [
        ("[Status]", property("status", None)),
        ("[status:]", property("status", None)),
        (r#"[status:""]"#, property("status", None)),
        ("[status:Done]", property("status", Some("done"))),
        ("[Übersicht:JA]", property("übersicht", Some("ja"))),
        (
            "[due date: next week ]",
            property("due date", Some("next week")),
        ),
        ("[time:12:30]", property("time", Some("12:30"))),
        (
            r#"[person:"[[Anna]]"]"#,
            property("person", Some("[[anna]]")),
        ),
        (r#"[a: "x]:y" ]"#, property("a", Some("x]:y"))),
    ] {
        assert_eq!(parse_query(query), Expr::All(vec![expected]), "{query}");
    }
    assert_eq!(
        parse_query("-[a] ([b] OR [c])"),
        Expr::All(vec![
            Expr::Not(Box::new(property("a", None))),
            Expr::Any(vec![property("b", None), property("c", None)]),
        ])
    );
}

#[test]
fn other_brackets_stay_text() {
    for query in [
        "[[Note]]",
        "[ ]",
        "[]",
        "[:x]",
        "[text](url)",
        "a[1]",
        "[open",
        "[a:\"x]",
        "[a:\"x\" y]",
        "[a]b",
        "[a[b]",
        "\"see [a] here\"",
        "--[a]",
    ] {
        let q = format!("{:?}", parse_query(query));
        assert!(!q.contains("Property"), "{query}: {q}");
    }
    assert_eq!(terms("[[Note]] a[1]"), ["[[note]]", "a[1]"]);
}

#[test]
fn a_property_filter_finds_notes_by_their_frontmatter() {
    let (root, mut conn) = setup("q-properties");
    write(
        &root,
        "a.md",
        "---\nstatus: Done\npages: 12\nread: true\ndue date: 2026-12-24\n---\nalpha",
    );
    write(
        &root,
        "b.md",
        "---\nstatus:\ntags: [x]\nperson:\n  - \"[[Anna]]\"\n  - Bo\nübersicht: ja\n---\nbeta",
    );
    write(&root, "c.md", "status done");
    write(&root, ".nixe/highlights/h.md", "---\nstatus: done\n---\n");
    run(&mut conn, &root);
    for (query, expected) in [
        ("[status]", &["a.md", "b.md"][..]),
        ("[status:]", &["a.md", "b.md"]),
        ("[STATUS:done]", &["a.md"]),
        ("[status:do]", &[]),
        ("[pages:12]", &["a.md"]),
        ("[read:TRUE]", &["a.md"]),
        ("[due date:2026-12-24]", &["a.md"]),
        ("[person:bo]", &["b.md"]),
        (r#"[person:"[[Anna]]"]"#, &["b.md"]),
        ("[Übersicht:JA]", &["b.md"]),
        ("[status] -[status:done]", &["b.md"]),
        ("[status:done] OR [person]", &["a.md", "b.md"]),
        ("([pages] OR tag:#x) beta", &["b.md"]),
        ("-[status]", &[]),
    ] {
        assert_eq!(paths(&conn, query), expected, "{query}");
    }
    let hits = search(&conn, "[status]").unwrap();
    assert!(hits.iter().all(|h| h.snippets.is_empty() && h.matches == 0));
}
