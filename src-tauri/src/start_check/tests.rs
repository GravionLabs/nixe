use std::fs;

use super::*;
use crate::test_dir::TestDir;

#[test]
fn the_variable_names_the_result_file() {
    assert_eq!(result_file(None), None);
    assert_eq!(result_file(Some(OsString::new())), None);
    assert_eq!(
        result_file(Some("/tmp/result.json".into())),
        Some(PathBuf::from("/tmp/result.json"))
    );
}

#[test]
fn the_result_holds_what_is_open_and_the_violations() {
    let dir = TestDir::new("nixe-test-start-check-");
    let file = dir.join("result.json");
    let page = serde_json::from_str::<Page>(
        r#"{"text":"Vault index","violations":["img-src blocked http://x"]}"#,
    )
    .unwrap();
    Report::new(page, Some(Path::new("/v")), Some(Path::new("/v/Index.md")))
        .write(&file)
        .unwrap();
    let written: serde_json::Value = serde_json::from_slice(&fs::read(&file).unwrap()).unwrap();
    assert_eq!(
        written,
        serde_json::json!({
            "vault": "/v",
            "note": "/v/Index.md",
            "text": "Vault index",
            "missing": [],
            "violations": ["img-src blocked http://x"],
        })
    );
    // Renamed into place: no half-written file stays.
    assert_eq!(fs::read_dir(&*dir).unwrap().count(), 1);
}

#[test]
fn the_result_names_what_is_missing() {
    let report = Report::new(Page::default(), None, None);
    assert_eq!(
        report.missing,
        [
            "an open vault",
            "an open note",
            "the rendered text of a note"
        ]
    );
}

#[test]
fn a_result_that_cannot_be_written_is_an_error() {
    let dir = TestDir::new("nixe-test-start-check-");
    let report = Report::new(Page::default(), None, None);
    assert!(report.write(&dir.join("missing/result.json")).is_err());
}
