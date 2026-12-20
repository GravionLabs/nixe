//! The match ranges of the search snippets (#1673).

use super::search::search;
use super::tests::{run, setup, write};

#[test]
fn snippets_fold_diacritics_like_the_index() {
    let (root, mut conn) = setup("s-diacritics");
    write(&root, "a.md", "alles über Öfen");
    // Decomposed, as macOS writes file contents at times.
    write(&root, "b.md", "u\u{308}ber uns");
    run(&mut conn, &root);
    let text = |q: &str, path: &str| {
        let hits = search(&conn, q).unwrap();
        let hit = hits.iter().find(|h| h.path == path).unwrap();
        hit.snippets[0].text.clone()
    };
    assert_eq!(text("uber", "a.md"), "alles \u{1}über\u{2} Öfen");
    assert_eq!(text("über", "a.md"), "alles \u{1}über\u{2} Öfen");
    assert_eq!(text(r#""uber ofen""#, "a.md"), "alles \u{1}über Öfen\u{2}");
    assert_eq!(text("uber", "b.md"), "\u{1}u\u{308}ber\u{2} uns");
}
