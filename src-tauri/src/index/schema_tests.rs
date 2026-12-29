use tempfile::TempDir;

use super::open;

/// Whether an index of `version` is rebuilt when it is opened.
fn is_rebuilt(version: i32) -> bool {
    let base = TempDir::new().unwrap();
    let db = base.path().join("index/v.sqlite");
    open(&db)
        .unwrap()
        .pragma_update(None, "user_version", version)
        .unwrap();
    let conn = open(&db).unwrap();
    let v: i32 = conn
        .pragma_query_value(None, "user_version", |r| r.get(0))
        .unwrap();
    v > version
}

#[test]
fn an_index_with_links_from_code_in_quotes_is_rebuilt() {
    assert!(is_rebuilt(10));
}

#[test]
fn an_index_with_tags_from_link_targets_is_rebuilt() {
    assert!(is_rebuilt(11));
}
