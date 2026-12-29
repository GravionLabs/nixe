//! The shared cases of `fixtures/search-syntax.json`: the demo search runs them too
//! (`src/demo/nixe/search.spec.ts`), so both parsers agree.

use serde::Deserialize;

use super::search::search;
use super::tests::{run, setup, write};

#[derive(Deserialize)]
struct Fixture {
    notes: Vec<Note>,
    cases: Vec<Case>,
}

#[derive(Deserialize)]
struct Note {
    path: String,
    text: String,
}

#[derive(Deserialize)]
struct Case {
    query: String,
    paths: Vec<String>,
}

#[test]
fn every_shared_case_finds_its_notes() {
    let fixture: Fixture =
        serde_json::from_str(include_str!("../../../fixtures/search-syntax.json")).unwrap();
    let (root, mut conn) = setup("q-syntax");
    for note in &fixture.notes {
        write(&root, &note.path, &note.text);
    }
    run(&mut conn, &root);
    for case in &fixture.cases {
        let mut found: Vec<String> = search(&conn, &case.query)
            .unwrap()
            .into_iter()
            .map(|h| h.path)
            .collect();
        found.sort();
        let mut expected = case.paths.clone();
        expected.sort();
        assert_eq!(found, expected, "{}", case.query);
    }
}
