//! The order of texts with diacritics (#1673).

use super::*;

#[test]
fn umlauts_sort_with_their_base_letter() {
    let dir = TestDir::new("nixe-bases-collate-");
    let vault = dir.join("vault");
    fs::create_dir_all(&vault).unwrap();
    for (name, word) in [("a", "Zebra"), ("b", "Über"), ("c", "Öl"), ("d", "Ärger")] {
        fs::write(
            vault.join(format!("{name}.md")),
            format!("---\nword: {word}\n---\n"),
        )
        .unwrap();
    }
    let mut conn = index::open(&dir.join("index.sqlite")).unwrap();
    index::scan(&mut conn, &vault, |_| {}).unwrap();
    let sorted = ["d.md", "c.md", "b.md", "a.md"];
    assert_eq!(shown(&conn, "    sort: [{ property: word }]\n"), sorted);
    assert_eq!(shown(&conn, "    groupBy: { property: word }\n"), sorted);
    // `sort()` of a list orders texts the same way.
    let list = evaluated(
        &conn,
        "a.md",
        r#"["Zebra", "Öl", "Ärger"].sort().join(",")"#,
    );
    assert_eq!(list.value, json!("Ärger,Öl,Zebra"));
}
