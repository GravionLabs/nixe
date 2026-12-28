use super::*;
use crate::test_dir::TestDir;

/// The index of a vault that holds `files`.
fn indexed(files: &[(&str, &str)]) -> (TestDir, Connection) {
    let dir = TestDir::new("nixe-health-");
    let vault = dir.join("vault");
    for (path, text) in files {
        let file = vault.join(path);
        std::fs::create_dir_all(file.parent().unwrap()).unwrap();
        std::fs::write(file, text).unwrap();
    }
    let mut conn = crate::index::open(&dir.join("index.db")).unwrap();
    crate::index::scan(&mut conn, &vault, |_| {}).unwrap();
    (dir, conn)
}

fn orphan_paths(r: &HealthReport) -> Vec<&str> {
    r.orphans.iter().map(|n| n.path.as_str()).collect()
}

#[test]
fn missing_and_ambiguous_targets_are_broken_links() {
    let (_dir, conn) = indexed(&[
        ("Index.md", "[[Real]] [[Missing]]\n![[Nope]]\n[[Twin]]\n"),
        ("Real.md", ""),
        ("a/Twin.md", ""),
        ("b/Twin.md", ""),
    ]);
    let r = plain_report(&conn).unwrap();
    let got: Vec<_> = r
        .broken_links
        .iter()
        .map(|l| (l.line, l.target.as_str(), l.kind.as_str()))
        .collect();
    assert_eq!(
        got,
        [
            (1, "Missing", "link"),
            (2, "Nope", "embed"),
            (3, "Twin", "link")
        ]
    );
}

#[test]
fn orphans_have_no_link_in_or_out_and_daily_notes_are_none() {
    let (_dir, conn) = indexed(&[
        ("In.md", ""),
        ("Out.md", "[[In]]\n"),
        ("Self.md", "[[Self]]\n"),
        ("Lonely.md", "alone"),
        ("daily/2026-11-16.md", "today"),
    ]);
    let r = plain_report(&conn).unwrap();
    assert_eq!(orphan_paths(&r), ["Lonely.md", "Self.md"]);
}

#[test]
fn weekly_and_monthly_notes_are_no_orphans_and_stay_in_the_other_lists() {
    let (_dir, conn) = indexed(&[
        ("journal/2026-11-16.md", "day"),
        ("journal/2026-W47.md", "[[Missing]]"),
        ("journal/2026-11.md", "month"),
        ("other/2026-11.md", "same name"),
        ("journal/2026-W60.md", "no such week"),
        ("journal/2026-13.md", "no such month"),
        ("journal/2026-W05 Ideas.md", "ideas"),
    ]);
    let r = plain_report(&conn).unwrap();
    assert_eq!(
        orphan_paths(&r),
        [
            "journal/2026-13.md",
            "journal/2026-W05 Ideas.md",
            "journal/2026-W60.md"
        ]
    );
    assert_eq!(r.broken_links[0].source, "journal/2026-W47.md");
    assert_eq!(
        r.duplicates[0].paths,
        ["journal/2026-11.md", "other/2026-11.md"]
    );
}

#[test]
fn duplicate_basenames_are_grouped() {
    let (_dir, conn) = indexed(&[
        ("Note.md", ""),
        ("folder/note.md", ""),
        ("folder/Twin.md", ""),
        ("other/Twin.md", ""),
        ("Single.md", ""),
    ]);
    let r = plain_report(&conn).unwrap();
    let got: Vec<_> = r
        .duplicates
        .iter()
        .map(|g| (g.name.as_str(), g.paths.join(" ")))
        .collect();
    assert_eq!(
        got,
        [
            ("Note", "Note.md folder/note.md".to_string()),
            ("Twin", "folder/Twin.md other/Twin.md".to_string()),
        ]
    );
}

#[test]
fn attachments_nothing_uses_are_reported_but_no_base_or_hidden_file() {
    let (_dir, conn) = indexed(&[
        ("A.md", "![[used.png]]\n"),
        ("assets/used.png", "x"),
        ("assets/unused.png", "x"),
        ("Library.base", "views: []\n"),
        (".hidden/x.json", "{}"),
    ]);
    let r = plain_report(&conn).unwrap();
    assert_eq!(r.unused_attachments, ["assets/unused.png"]);
}

#[test]
fn excluded_folders_are_left_out_of_every_list() {
    let (_dir, conn) = indexed(&[
        ("Home.md", "[[Real]]\n"),
        ("Real.md", "[[Home]]\n"),
        ("lonely.md", "alone"),
        ("templates/T.md", "[[{{title}}]] [[Real]]\n"),
        ("archive/old.md", "[[gone]]\n"),
        ("archive/Home.md", "dup"),
        ("archive/pic.png", "x"),
    ]);
    let all = plain_report(&conn).unwrap();
    assert_eq!(all.broken_links.len(), 2);
    assert_eq!(all.duplicates.len(), 1);
    assert_eq!(all.unused_attachments, ["archive/pic.png"]);
    let exclude = ["templates".to_string(), "archive/".to_string()];
    let kept = report(&conn, &exclude, &DatedNotes::default()).unwrap();
    assert!(kept.broken_links.is_empty());
    assert!(kept.duplicates.is_empty());
    assert!(kept.unused_attachments.is_empty());
    assert_eq!(orphan_paths(&kept), ["lonely.md"]);
}

#[test]
fn folders_match_whole_path_segments() {
    assert!(in_folder("archive/a.md", "archive"));
    assert!(in_folder("archive/x/a.md", "archive/"));
    assert!(in_folder("archive/a.md", "./archive"));
    assert!(!in_folder("archive2/a.md", "archive"));
    assert!(!in_folder("a.md", ""));
    assert!(!in_folder("a.md", "/"));
}

#[test]
fn missing_anchors_are_reported_apart_from_missing_notes() {
    let dir = crate::test_dir::TestDir::new("nixe-health-");
    let vault = dir.join("vault");
    std::fs::create_dir_all(vault.join("archive")).unwrap();
    let target = "# Top: A | B?\n## Inner\nText ^b1\n```\n# Code\ncode ^code\n```\n";
    std::fs::write(vault.join("Note.md"), target).unwrap();
    std::fs::write(
        vault.join("Links.md"),
        "[[Note#top a b]] [[Note#Top: A B#Inner]] [[Note#^b1]] [[Note#highlight=x1]]\n\
         [[Gone#Heading]] [[doc.pdf#page=2]] [x](Note.md#nope) [[Note]]\n\
         ![[Note#Code]] [[Note#^code]] [[Note#^B1]] [[Note#Top#Nope]] [[#Own]]\n",
    )
    .unwrap();
    std::fs::write(vault.join("archive/Old.md"), "[[Note#Nope]]").unwrap();
    std::fs::write(vault.join("doc.pdf"), "pdf").unwrap();
    let mut conn = crate::index::open(&dir.join("index.db")).unwrap();
    crate::index::scan(&mut conn, &vault, |_| {}).unwrap();
    let r = report(&conn, &["archive".to_string()], &DatedNotes::default()).unwrap();
    let got: Vec<_> = r
        .missing_anchors
        .iter()
        .map(|l| (l.line, l.target.as_str(), l.kind.as_str()))
        .collect();
    assert_eq!(
        got,
        [
            (3, "Note#Code", "embed"),
            (3, "Note#^code", "link"),
            (3, "Note#^B1", "link"),
            (3, "Note#Top#Nope", "link"),
            (3, "#Own", "link"),
        ]
    );
    let broken: Vec<_> = r.broken_links.iter().map(|l| l.target.as_str()).collect();
    assert_eq!(broken, ["Gone"]);
}

#[test]
fn large_attachments_are_listed_biggest_first() {
    let dir = crate::test_dir::TestDir::new("nixe-health-");
    let conn = crate::index::open(&dir.join("index.db")).unwrap();
    conn.execute_batch(
        "INSERT INTO files VALUES ('a.png', 100, 0, 0), ('photo.jpg', 10000, 0, 0),
           ('scan.pdf', 20000, 0, 0), ('big.md', 99999, 0, 0), ('.x/big.bin', 99999, 0, 0),
           ('archive/old.pdf', 30000, 0, 0);",
    )
    .unwrap();
    let r = report_with(
        &conn,
        &["archive".to_string()],
        1000,
        &DatedNotes::default(),
    )
    .unwrap();
    let got: Vec<_> = r
        .large_attachments
        .iter()
        .map(|a| (a.path.as_str(), a.size))
        .collect();
    assert_eq!(got, [("scan.pdf", 20000), ("photo.jpg", 10000)]);
}

#[test]
fn orphans_leave_out_the_daily_notes_of_the_vaults_format() {
    let dir = crate::test_dir::TestDir::new("nixe-health-");
    let vault = dir.join("vault");
    std::fs::create_dir_all(vault.join(".nixe")).unwrap();
    let config = r#"{"daily":{"format":"DD.MM.YYYY"}}"#;
    std::fs::write(vault.join(".nixe/config.json"), config).unwrap();
    std::fs::write(vault.join("19.12.2026.md"), "today").unwrap();
    std::fs::write(vault.join("2026-12-19.md"), "other").unwrap();
    let mut conn = crate::index::open(&dir.join("index.db")).unwrap();
    crate::index::scan(&mut conn, &vault, |_| {}).unwrap();
    let daily = DatedNotes::of_vault(&vault);
    let r = report_with(&conn, &[], LARGE_ATTACHMENT_BYTES, &daily).unwrap();
    let got: Vec<_> = r.orphans.iter().map(|n| n.path.as_str()).collect();
    assert_eq!(got, ["2026-12-19.md"]);
}
