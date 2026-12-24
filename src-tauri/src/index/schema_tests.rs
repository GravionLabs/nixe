use tempfile::TempDir;

use super::open;

#[test]
fn an_index_with_links_from_code_in_quotes_is_rebuilt() {
    let base = TempDir::new().unwrap();
    let db = base.path().join("index/v.sqlite");
    open(&db)
        .unwrap()
        .pragma_update(None, "user_version", 10)
        .unwrap();
    let conn = open(&db).unwrap();
    let v: i32 = conn
        .pragma_query_value(None, "user_version", |r| r.get(0))
        .unwrap();
    assert!(v > 10);
}
