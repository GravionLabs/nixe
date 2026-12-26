use std::fs;
use std::path::{Path, PathBuf};
use std::time::Instant;

use rusqlite::Connection;

use super::scan::ScanSummary;
use super::*;
use crate::test_dir::TestDir;

fn temp_dir(name: &str) -> TestDir {
    TestDir::new(&format!("nixe-index-{name}-"))
}

/// The `vault` folder of a scratch directory; the scratch directory goes with it.
pub(super) struct Vault {
    root: PathBuf,
    _base: TestDir,
}

impl std::ops::Deref for Vault {
    type Target = Path;

    fn deref(&self) -> &Path {
        &self.root
    }
}

impl AsRef<Path> for Vault {
    fn as_ref(&self) -> &Path {
        &self.root
    }
}

pub(super) fn write(root: &Path, rel: &str, text: &str) {
    let path = root.join(rel);
    fs::create_dir_all(path.parent().unwrap()).unwrap();
    fs::write(path, text).unwrap();
}

/// A vault and an index database next to it (outside the vault).
pub(super) fn setup(name: &str) -> (Vault, Connection) {
    let base = temp_dir(name);
    let root = base.join("vault");
    fs::create_dir_all(&root).unwrap();
    let conn = open(&base.join("index/v.sqlite")).unwrap();
    (Vault { root, _base: base }, conn)
}

pub(super) fn run(conn: &mut Connection, root: &Path) -> ScanSummary {
    scan(conn, root, |_| {}).unwrap()
}

fn tables(conn: &Connection) -> Vec<String> {
    let mut stmt = conn
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
        .unwrap();
    stmt.query_map([], |r| r.get(0))
        .unwrap()
        .map(Result::unwrap)
        .collect()
}

#[test]
fn creates_the_versioned_schema() {
    let (_, conn) = setup("schema");
    let names = tables(&conn);
    for t in [
        "notes",
        "links",
        "tags",
        "headings",
        "tasks",
        "properties",
        "notes_fts",
    ] {
        assert!(names.iter().any(|n| n == t), "missing table {t}");
    }
    let v: i32 = conn
        .pragma_query_value(None, "user_version", |r| r.get(0))
        .unwrap();
    assert_eq!(v, SCHEMA_VERSION);
}

#[test]
fn a_version_bump_rebuilds_the_index() {
    let base = temp_dir("bump");
    let root = base.join("vault");
    write(&root, "a.md", "# A");
    let db = base.join("index/v.sqlite");
    {
        let mut conn = open(&db).unwrap();
        run(&mut conn, &root);
        assert_eq!(read::notes(&conn).unwrap().len(), 1);
        conn.pragma_update(None, "user_version", SCHEMA_VERSION - 1)
            .unwrap();
    }
    let conn = open(&db).unwrap();
    assert!(read::notes(&conn).unwrap().is_empty());
    let v: i32 = conn
        .pragma_query_value(None, "user_version", |r| r.get(0))
        .unwrap();
    assert_eq!(v, SCHEMA_VERSION);
}

#[test]
fn a_corrupt_file_is_replaced() {
    let base = temp_dir("corrupt");
    let db = base.join("index/v.sqlite");
    fs::create_dir_all(db.parent().unwrap()).unwrap();
    fs::write(
        &db,
        "this is not a database, but long enough to be read as one".repeat(50),
    )
    .unwrap();
    let conn = open(&db).unwrap();
    assert!(tables(&conn).contains(&"notes".to_string()));
}

#[test]
fn the_index_path_depends_on_the_vault() {
    let data = Path::new("/data");
    let a = index_path(data, Path::new("/vaults/a"));
    assert_eq!(a, index_path(data, Path::new("/vaults/a")));
    assert_ne!(a, index_path(data, Path::new("/vaults/b")));
    assert_eq!(a.parent().unwrap(), Path::new("/data/index"));
    assert_eq!(a.extension().unwrap(), "sqlite");
}

#[test]
fn indexes_notes_with_all_their_metadata() {
    let (root, mut conn) = setup("full");
    write(
        &root,
        "Home.md",
        "---\ntags: [project]\naliases: [Start]\nstatus: open\ncount: 3\ndone: true\n---\n# Title\n\nSee [[Other]] and ![[img.png]] #inline\n\n## Sub\n[md](Other.md)\n",
    );
    write(&root, "dir/Other.md", "other note");
    write(&root, "img.png", "png");
    let summary = run(&mut conn, &root);
    assert_eq!(summary.extracted, 2);

    let notes = read::notes(&conn).unwrap();
    assert_eq!(
        notes.iter().map(|n| n.path.as_str()).collect::<Vec<_>>(),
        ["Home.md", "dir/Other.md"]
    );
    assert_eq!(notes[1].title, "Other");
    assert_eq!(notes[0].aliases, ["Start"]);
    assert!(notes[1].aliases.is_empty());

    let meta = read::note_meta(&conn, "Home.md").unwrap().unwrap();
    assert_eq!(meta.aliases, ["Start"]);
    assert_eq!(meta.tags, ["project", "inline"]);
    assert_eq!(
        meta.headings
            .iter()
            .map(|h| (h.level, h.text.as_str()))
            .collect::<Vec<_>>(),
        [(1, "Title"), (2, "Sub")]
    );
    let kinds: Vec<(&str, &str, Option<&str>)> = meta
        .links
        .iter()
        .map(|l| (l.kind.as_str(), l.target.as_str(), l.resolved.as_deref()))
        .collect();
    assert_eq!(
        kinds,
        [
            ("link", "Other", Some("dir/Other.md")),
            ("embed", "img.png", Some("img.png")),
            ("markdown", "Other.md", Some("dir/Other.md")),
        ]
    );
    let prop = |k: &str| meta.properties.iter().find(|p| p.key == k).unwrap();
    assert_eq!(prop("status").kind, "text");
    assert_eq!(prop("count").kind, "number");
    assert_eq!(prop("count").value, serde_json::json!(3));
    assert_eq!(prop("done").kind, "checkbox");
    assert_eq!(prop("done").value, serde_json::json!(true));
    assert!(read::note_meta(&conn, "missing.md").unwrap().is_none());
}

#[test]
fn full_text_search_finds_bodies() {
    let (root, mut conn) = setup("fts");
    write(&root, "a.md", "the quick brown fox");
    write(&root, "b.md", "lazy dogs sleep");
    run(&mut conn, &root);
    let hits: Vec<String> = conn
        .prepare("SELECT n.path FROM notes_fts f JOIN notes n ON n.id = f.rowid WHERE notes_fts MATCH 'fox'")
        .unwrap()
        .query_map([], |r| r.get(0))
        .unwrap()
        .map(Result::unwrap)
        .collect();
    assert_eq!(hits, ["a.md"]);
}

#[test]
fn related_ranks_by_closeness_and_says_why() {
    let (root, mut conn) = setup("related");
    write(
        &root,
        "Open.md",
        "#a #b #c\n[[Mutual]] [[Out]] [[Attach.png]]",
    );
    write(&root, "Mutual.md", "[[Open]]");
    write(&root, "Out.md", "text");
    write(&root, "Back.md", "[[Open]]");
    write(&root, "Hub.md", "# Hub\n[[Open]] [[Sibling]] [[Mutual]]");
    write(&root, "Hub2.md", "[[Open]] [[Sibling]]");
    write(&root, "Sibling.md", "text");
    write(&root, "Tagged.md", "#a #b");
    write(&root, "Tag1.md", "#c");
    write(&root, "Unrelated.md", "#z");
    run(&mut conn, &root);
    let rel = read::related(&conn, "Open.md").unwrap();
    let got: Vec<(&str, u32, Vec<&str>)> = rel
        .iter()
        .map(|r| {
            (
                r.path.as_str(),
                r.score,
                r.reasons.iter().map(String::as_str).collect(),
            )
        })
        .collect();
    assert_eq!(
        got,
        [
            (
                "Mutual.md",
                115,
                vec!["links both ways", "both linked from Hub"]
            ),
            ("Back.md", 60, vec!["links here"]),
            ("Hub.md", 60, vec!["links here"]),
            ("Hub2.md", 60, vec!["links here"]),
            ("Out.md", 50, vec!["linked from here"]),
            ("Sibling.md", 30, vec!["both linked from Hub and 1 more"]),
            ("Tagged.md", 10, vec!["2 shared tags"]),
            ("Tag1.md", 5, vec!["1 shared tag"]),
        ]
    );
    assert!(read::related(&conn, "Missing.md").unwrap().is_empty());
}

#[test]
fn backlinks_and_tags() {
    let (root, mut conn) = setup("back");
    write(&root, "Target.md", "#shared\n[[#Self]] # Self");
    write(
        &root,
        "a.md",
        "[[Target]] and [[Target#Part|alias]] #shared #solo",
    );
    write(&root, "b.md", "![[Target]]");
    write(&root, "c.md", "[[Nowhere]]");
    run(&mut conn, &root);
    let back = read::backlinks(&conn, "Target.md").unwrap();
    assert_eq!(
        back.iter()
            .map(|b| (b.source.as_str(), b.kind.as_str()))
            .collect::<Vec<_>>(),
        [("a.md", "link"), ("a.md", "link"), ("b.md", "embed")]
    );
    assert_eq!(back[1].heading.as_deref(), Some("Part"));
    assert_eq!(back[1].alias.as_deref(), Some("alias"));
    assert_eq!(
        (back[0].line, back[0].context.as_str()),
        (1, "[[Target]] and [[Target#Part|alias]] #shared #solo")
    );
    assert!(read::backlinks(&conn, "c.md").unwrap().is_empty());

    let tags = read::tags(&conn).unwrap();
    assert_eq!((tags[0].tag.as_str(), tags[0].count), ("shared", 2));
    assert!(tags.iter().any(|t| t.tag == "solo" && t.count == 1));
}

#[test]
fn unlinked_mentions_of_the_title_and_the_aliases() {
    let (root, mut conn) = setup("mentions");
    write(
        &root,
        "Target.md",
        "---\naliases: [Tgt]\n---\nTarget talks about target",
    );
    write(
        &root,
        "a.md",
        "intro\nI like the target and Tgt.\n[[Target]] `target`\n```\ntarget\n```\n",
    );
    write(
        &root,
        "sub/b.md",
        "no mention, only [[Target|target]] and [t](Target.md)",
    );
    run(&mut conn, &root);
    let found = read::unlinked_mentions(&conn, "Target.md").unwrap();
    assert_eq!(
        found
            .iter()
            .map(|m| (m.source.as_str(), m.line, m.text.as_str()))
            .collect::<Vec<_>>(),
        [("a.md", 2, "target"), ("a.md", 2, "Tgt")]
    );
    assert_eq!(found[0].context, "I like the target and Tgt.");
    assert_eq!(
        &"I like the target and Tgt."[found[1].start..found[1].end],
        "Tgt"
    );
    assert!(read::unlinked_mentions(&conn, "missing.md")
        .unwrap()
        .is_empty());
}

#[test]
fn skips_internal_directories_and_ignored_files() {
    let (root, mut conn) = setup("skip");
    write(&root, "a.md", "a");
    write(&root, ".obsidian/x.md", "x");
    write(&root, ".git/y.md", "y");
    write(&root, ".trash/z.md", "z");
    write(&root, "build/out.md", "o");
    write(&root, ".gitignore", "build/\n");
    run(&mut conn, &root);
    let paths: Vec<String> = read::notes(&conn)
        .unwrap()
        .into_iter()
        .map(|n| n.path)
        .collect();
    assert_eq!(paths, ["a.md"]);
}

#[test]
fn a_rescan_extracts_only_what_changed() {
    let (root, mut conn) = setup("incr");
    write(&root, "a.md", "[[b]] #one");
    write(&root, "b.md", "b");
    write(&root, "c.md", "c");
    assert_eq!(run(&mut conn, &root).extracted, 3);
    assert_eq!(run(&mut conn, &root), ScanSummary::default());

    // Same size, newer mtime is a change; the extraction sees the new text.
    write(&root, "a.md", "[[c]] #two");
    let file = fs::File::options()
        .write(true)
        .open(root.join("a.md"))
        .unwrap();
    file.set_modified(std::time::SystemTime::now() + std::time::Duration::from_secs(5))
        .unwrap();
    assert_eq!(run(&mut conn, &root).extracted, 1);
    let meta = read::note_meta(&conn, "a.md").unwrap().unwrap();
    assert_eq!(meta.tags, ["two"]);
    assert_eq!(meta.links[0].resolved.as_deref(), Some("c.md"));
    assert!(read::backlinks(&conn, "b.md").unwrap().is_empty());
    assert_eq!(read::backlinks(&conn, "c.md").unwrap().len(), 1);
}

#[test]
fn a_size_change_alone_is_detected() {
    let (root, mut conn) = setup("size");
    write(&root, "a.md", "one");
    run(&mut conn, &root);
    conn.execute("UPDATE files SET mtime_ns = 0, size = 1", [])
        .unwrap();
    assert_eq!(run(&mut conn, &root).extracted, 1);
}

#[test]
fn deleted_notes_leave_the_index_and_links_stop_resolving() {
    let (root, mut conn) = setup("delete");
    write(&root, "a.md", "[[b]] #t");
    write(&root, "b.md", "bee #t");
    run(&mut conn, &root);
    fs::remove_file(root.join("b.md")).unwrap();
    let summary = run(&mut conn, &root);
    assert_eq!((summary.extracted, summary.removed), (0, 1));
    assert_eq!(read::notes(&conn).unwrap().len(), 1);
    assert_eq!(
        read::note_meta(&conn, "a.md").unwrap().unwrap().links[0].resolved,
        None
    );
    assert_eq!(read::tags(&conn).unwrap()[0].count, 1);
    let fts: i64 = conn
        .query_row("SELECT COUNT(*) FROM notes_fts", [], |r| r.get(0))
        .unwrap();
    assert_eq!(fts, 1);
}

#[test]
fn a_new_note_resolves_links_that_were_dangling() {
    let (root, mut conn) = setup("late");
    write(&root, "a.md", "[[later]]");
    run(&mut conn, &root);
    write(&root, "later.md", "here");
    run(&mut conn, &root);
    let meta = read::note_meta(&conn, "a.md").unwrap().unwrap();
    assert_eq!(meta.links[0].resolved.as_deref(), Some("later.md"));
}

#[test]
fn reports_progress_and_writes_nothing_into_the_vault() {
    let (root, mut conn) = setup("progress");
    write(&root, "a.md", "a");
    write(&root, "b.md", "b");
    write(&root, "pic.png", "p");
    let before: Vec<_> = crate::vault::walk_vault(&root);
    let mut seen = Vec::new();
    scan(&mut conn, &root, |p| seen.push(p)).unwrap();
    assert_eq!(seen.first().map(|p| (p.done, p.total)), Some((0, 2)));
    assert_eq!(seen.last().map(|p| (p.done, p.total)), Some((2, 2)));
    assert_eq!(crate::vault::walk_vault(&root), before);
}

#[test]
fn scans_2000_notes_quickly() {
    let (root, mut conn) = setup("perf");
    for i in 0..2000 {
        write(
            &root,
            &format!("folder{}/note{i}.md", i % 20),
            &format!(
                "---\ntags: [t{}]\nstatus: open\n---\n# Note {i}\n\nLinks to [[note{}]] and [[note{}]] #tag{}\n\n## Part\n{}\n",
                i % 10,
                (i + 1) % 2000,
                (i + 7) % 2000,
                i % 30,
                "lorem ipsum dolor sit amet ".repeat(40)
            ),
        );
    }
    let start = Instant::now();
    assert_eq!(run(&mut conn, &root).extracted, 2000);
    let full = start.elapsed();
    let start = Instant::now();
    assert_eq!(run(&mut conn, &root), ScanSummary::default());
    let rescan = start.elapsed();
    eprintln!("full scan {full:?}, no-change rescan {rescan:?}");
    // The limits are 5 s and 500 ms; unoptimized test builds get generous headroom.
    let factor = if cfg!(debug_assertions) { 4 } else { 1 };
    assert!(full.as_millis() < 5000 * factor, "full scan took {full:?}");
    assert!(rescan.as_millis() < 500 * factor, "rescan took {rescan:?}");
}

#[test]
fn a_second_opener_during_creation_keeps_the_database() {
    // Switching a new file to WAL does not call the busy handler while other connections open it
    // (#207), so one round fails only now and then; many rounds make a regression certain.
    for round in 0..30 {
        let base = temp_dir(&format!("race-{round}"));
        let db = base.join("index/v.sqlite");
        let handles: Vec<_> = (0..8)
            .map(|_| {
                let db = db.clone();
                std::thread::spawn(move || {
                    let conn = open(&db).unwrap();
                    assert!(tables(&conn).contains(&"notes".to_string()));
                })
            })
            .collect();
        for h in handles {
            h.join().unwrap();
        }
    }
}

#[test]
fn a_busy_database_is_not_deleted() {
    let base = temp_dir("busy");
    let db = base.join("index/v.sqlite");
    let mut first = open(&db).unwrap();
    let root = base.join("vault");
    write(&root, "a.md", "kept");
    run(&mut first, &root);
    // Opening again while the first connection holds a write transaction must not delete the file.
    let tx = first.transaction().unwrap();
    tx.execute("UPDATE files SET size = size", []).unwrap();
    let second = open(&db).unwrap();
    assert_eq!(read::notes(&second).unwrap().len(), 1);
    tx.commit().unwrap();
}

mod watching {
    use super::*;
    use crate::index::watch::{apply_changes, map_events, ChangeKind, VaultChange};

    fn events(root: &Path, conn: &Connection, rels: &[&str]) -> Vec<VaultChange> {
        let raw: Vec<PathBuf> = rels.iter().map(|r| root.join(r)).collect();
        map_events(conn, root, &raw).unwrap()
    }

    fn kinds(changes: &[VaultChange]) -> Vec<(&str, ChangeKind)> {
        changes.iter().map(|c| (c.path.as_str(), c.kind)).collect()
    }

    #[test]
    fn maps_create_modify_and_remove_by_what_is_on_disk() {
        let (root, mut conn) = setup("map");
        write(&root, "keep.md", "one");
        write(&root, "gone.md", "two two");
        run(&mut conn, &root);
        write(&root, "keep.md", "changed text");
        write(&root, "new/fresh.md", "x");
        fs::remove_file(root.join("gone.md")).unwrap();
        let changes = events(&root, &conn, &["keep.md", "new/fresh.md", "gone.md"]);
        assert_eq!(
            kinds(&changes),
            [
                ("gone.md", ChangeKind::Remove),
                ("keep.md", ChangeKind::Modify),
                ("new/fresh.md", ChangeKind::Create)
            ]
        );
    }

    #[test]
    fn ignores_hidden_vault_folders_and_outside_paths() {
        let (root, conn) = setup("ignored");
        write(&root, ".git/x.md", "x");
        write(&root, ".obsidian/y.json", "y");
        let outside = root.parent().unwrap().join("other.md");
        fs::write(&outside, "z").unwrap();
        let raw = vec![
            root.join(".git/x.md"),
            root.join(".obsidian/y.json"),
            outside,
        ];
        assert!(map_events(&conn, &root, &raw).unwrap().is_empty());
    }

    #[test]
    fn a_moved_file_is_one_rename() {
        let (root, mut conn) = setup("rename");
        write(&root, "old.md", "same size");
        run(&mut conn, &root);
        fs::create_dir_all(root.join("dir")).unwrap();
        fs::rename(root.join("old.md"), root.join("dir/new.md")).unwrap();
        let changes = events(&root, &conn, &["old.md", "dir/new.md"]);
        assert_eq!(
            changes,
            [VaultChange {
                path: "dir/new.md".into(),
                kind: ChangeKind::Rename,
                from: Some("old.md".into())
            }]
        );
    }

    /// Sets the modification time of `rel` to `secs` after the epoch.
    fn set_mtime(root: &Path, rel: &str, secs: u64) {
        fs::File::options()
            .write(true)
            .open(root.join(rel))
            .unwrap()
            .set_modified(std::time::UNIX_EPOCH + std::time::Duration::from_secs(secs))
            .unwrap();
    }

    fn renames(changes: &[VaultChange]) -> Vec<(&str, &str)> {
        changes
            .iter()
            .filter_map(|c| Some((c.from.as_deref()?, c.path.as_str())))
            .collect()
    }

    /// Indexes `old` with `before`, replaces it by `new` with `after` (modified at
    /// `after_secs`) and maps both paths.
    fn replaced(
        name: &str,
        (old, before): (&str, &str),
        (new, after): (&str, &str),
        after_secs: u64,
    ) -> Vec<VaultChange> {
        let (root, mut conn) = setup(name);
        write(&root, old, before);
        set_mtime(&root, old, 1_000);
        run(&mut conn, &root);
        fs::remove_file(root.join(old)).unwrap();
        write(&root, new, after);
        set_mtime(&root, new, after_secs);
        events(&root, &conn, &[old, new])
    }

    const REMOVE_AND_CREATE: [(&str, ChangeKind); 2] =
        [("A.md", ChangeKind::Remove), ("B.md", ChangeKind::Create)];

    #[test]
    fn two_empty_notes_are_no_rename() {
        let changes = replaced("empty-pair", ("A.md", ""), ("B.md", ""), 2_000);
        assert_eq!(kinds(&changes), REMOVE_AND_CREATE);
    }

    #[test]
    fn two_notes_of_the_same_size_and_other_content_are_no_rename() {
        // Also when the time was preserved: the content decides for a note.
        for secs in [1_000, 2_000] {
            let changes = replaced("other-text", ("A.md", "one"), ("B.md", "two"), secs);
            assert_eq!(kinds(&changes), REMOVE_AND_CREATE, "{secs}");
        }
    }

    #[test]
    fn two_other_files_of_the_same_size_are_no_rename() {
        let changes = replaced("other-bytes", ("a.png", "one"), ("b.png", "two"), 2_000);
        assert_eq!(
            kinds(&changes),
            [("a.png", ChangeKind::Remove), ("b.png", ChangeKind::Create)]
        );
    }

    #[test]
    fn a_note_written_again_under_another_name_is_a_rename() {
        // What a `git pull` of a renamed note does: the same text, a new time.
        let changes = replaced("rewritten", ("A.md", "text"), ("B.md", "text"), 2_000);
        assert_eq!(renames(&changes), [("A.md", "B.md")]);
    }

    #[test]
    fn a_moved_empty_note_and_a_moved_attachment_are_renames() {
        for (name, text) in [("empty.md", ""), ("pic.png", "bytes")] {
            let (root, mut conn) = setup("moved");
            write(&root, name, text);
            run(&mut conn, &root);
            let new = format!("dir/{name}");
            fs::create_dir_all(root.join("dir")).unwrap();
            fs::rename(root.join(name), root.join(&new)).unwrap();
            let changes = events(&root, &conn, &[name, &new]);
            assert_eq!(renames(&changes), [(name, new.as_str())]);
            assert_eq!(changes.len(), 1);
        }
    }

    #[test]
    fn files_of_one_size_moved_together_are_each_a_rename() {
        let (root, mut conn) = setup("moved-together");
        write(&root, "a.md", "one");
        write(&root, "b.md", "two");
        run(&mut conn, &root);
        fs::rename(root.join("a.md"), root.join("x.md")).unwrap();
        fs::rename(root.join("b.md"), root.join("y.md")).unwrap();
        let changes = events(&root, &conn, &["a.md", "b.md", "x.md", "y.md"]);
        assert_eq!(renames(&changes), [("a.md", "x.md"), ("b.md", "y.md")]);
    }

    #[test]
    fn a_move_that_could_be_of_either_of_two_equal_notes_is_no_rename() {
        for (name, before, after) in [
            ("two-old", vec!["a.md", "b.md"], vec!["x.md"]),
            ("two-new", vec!["a.md"], vec!["x.md", "y.md"]),
        ] {
            let (root, mut conn) = setup(name);
            for rel in &before {
                write(&root, rel, "same");
            }
            run(&mut conn, &root);
            for rel in &before {
                fs::remove_file(root.join(rel)).unwrap();
            }
            for rel in &after {
                write(&root, rel, "same");
            }
            let changes = events(&root, &conn, &[before.clone(), after.clone()].concat());
            assert!(renames(&changes).is_empty(), "{name}");
            assert_eq!(changes.len(), before.len() + after.len(), "{name}");
        }
    }

    #[test]
    fn a_removed_folder_removes_its_files() {
        let (root, mut conn) = setup("rmdir");
        write(&root, "d/a.md", "a");
        write(&root, "d/b.md", "bb");
        run(&mut conn, &root);
        fs::remove_dir_all(root.join("d")).unwrap();
        let changes = events(&root, &conn, &["d"]);
        assert_eq!(
            kinds(&changes),
            [
                ("d/a.md", ChangeKind::Remove),
                ("d/b.md", ChangeKind::Remove)
            ]
        );
    }

    #[test]
    fn an_empty_folder_is_created_and_removed() {
        let (root, conn) = setup("emptydir");
        fs::create_dir_all(root.join("fresh")).unwrap();
        let changes = events(&root, &conn, &["fresh"]);
        assert_eq!(kinds(&changes), [("fresh", ChangeKind::Create)]);
        fs::remove_dir(root.join("fresh")).unwrap();
        let changes = events(&root, &conn, &["fresh"]);
        assert_eq!(kinds(&changes), [("fresh", ChangeKind::Remove)]);
    }

    #[test]
    fn the_temp_file_of_an_own_write_is_no_change() {
        let (root, conn) = setup("owntmp");
        write(&root, "a.md", "one");
        write(&root, ".a.md.nixe-tmp", "two");
        assert_eq!(
            kinds(&events(&root, &conn, &[".a.md.nixe-tmp"])),
            Vec::<(&str, ChangeKind)>::new()
        );
    }

    #[test]
    fn applies_changes_to_the_index_like_a_full_scan() {
        let (root, mut conn) = setup("apply");
        write(&root, "a.md", "see [[b]]");
        write(&root, "b.md", "# B");
        run(&mut conn, &root);
        assert_eq!(read::backlinks(&conn, "b.md").unwrap().len(), 1);

        // modify, create and remove at once
        write(&root, "a.md", "see [[c]] #tag");
        write(&root, "c.md", "# C note");
        fs::remove_file(root.join("b.md")).unwrap();
        let changes = events(&root, &conn, &["a.md", "c.md", "b.md"]);
        let summary = apply_changes(&mut conn, &root, &changes).unwrap();
        assert_eq!(summary.extracted, 2);
        assert_eq!(summary.removed, 1);
        assert!(read::note_meta(&conn, "b.md").unwrap().is_none());
        assert_eq!(read::backlinks(&conn, "c.md").unwrap()[0].source, "a.md");
        assert_eq!(
            read::note_meta(&conn, "a.md").unwrap().unwrap().tags,
            ["tag"]
        );

        // a full scan finds nothing left to do
        assert_eq!(run(&mut conn, &root), ScanSummary::default());
    }

    #[test]
    fn a_rename_moves_the_row_and_keeps_links_resolved() {
        let (root, mut conn) = setup("move");
        write(&root, "a.md", "link to [[note]]");
        write(&root, "note.md", "body text");
        run(&mut conn, &root);
        fs::create_dir_all(root.join("sub")).unwrap();
        fs::rename(root.join("note.md"), root.join("sub/note.md")).unwrap();
        let changes = events(&root, &conn, &["note.md", "sub/note.md"]);
        apply_changes(&mut conn, &root, &changes).unwrap();
        assert!(read::note_meta(&conn, "note.md").unwrap().is_none());
        assert!(read::note_meta(&conn, "sub/note.md").unwrap().is_some());
        assert_eq!(read::backlinks(&conn, "sub/note.md").unwrap().len(), 1);
        assert_eq!(run(&mut conn, &root), ScanSummary::default());
    }
}

mod searching {
    use super::*;
    use crate::index::search::{parse_query, search};

    #[test]
    fn translates_words_phrases_and_operators() {
        let q = parse_query(r#"foo "exact phrase" tag:#Work path:notes/sub/ b"ar"#);
        assert_eq!(q.fts.as_deref(), Some(r#""foo"* "exact phrase" "bar"*"#));
        assert_eq!(q.tags, ["work"]);
        assert_eq!(q.paths, ["notes/sub/"]);
        assert_eq!(q.terms, ["foo", "exact phrase", "bar"]);
    }

    #[test]
    fn operators_take_a_quoted_operand_and_junk_is_dropped() {
        let q = parse_query(r#"tag:# "" - * path:"#);
        assert!(q.is_empty());
        assert_eq!(
            parse_query(r#"say "a""b""#).fts.as_deref(),
            Some(r#""say"* "a" "b""#)
        );
        assert!(parse_query("   ").is_empty());
    }

    fn vault(name: &str) -> (Vault, Connection) {
        let (root, mut conn) = setup(name);
        write(
            &root,
            "a.md",
            "# A\nthe quick brown fox\njumps over the lazy dog #animals",
        );
        write(
            &root,
            "work/b.md",
            "---\ntags: [work]\n---\nA quick note about quickly foxes",
        );
        write(&root, "work/deep/c.md", "lazy sunday #work/plans");
        write(&root, "other/d.md", "quick but not tagged. 100% sure_thing");
        run(&mut conn, &root);
        (root, conn)
    }

    fn paths(conn: &Connection, q: &str) -> Vec<String> {
        let mut p: Vec<String> = search(conn, q)
            .unwrap()
            .into_iter()
            .map(|h| h.path)
            .collect();
        p.sort();
        p
    }

    #[test]
    fn finds_words_by_prefix_and_phrases_exactly() {
        let (_r, conn) = vault("s-words");
        assert_eq!(paths(&conn, "quick"), ["a.md", "other/d.md", "work/b.md"]);
        assert_eq!(paths(&conn, "fo"), ["a.md", "work/b.md"]);
        assert_eq!(paths(&conn, r#""quick brown""#), ["a.md"]);
        assert!(paths(&conn, r#""brown quick""#).is_empty());
        assert!(search(&conn, "").unwrap().is_empty());
    }

    #[test]
    fn narrows_by_tag_including_nested_tags_and_by_path() {
        let (_r, conn) = vault("s-filter");
        assert_eq!(paths(&conn, "lazy tag:#work"), ["work/deep/c.md"]);
        assert_eq!(paths(&conn, "tag:#work"), ["work/b.md", "work/deep/c.md"]);
        assert_eq!(paths(&conn, "tag:work/plans"), ["work/deep/c.md"]);
        assert_eq!(paths(&conn, "tag:#wor"), Vec::<String>::new());
        assert_eq!(paths(&conn, "quick path:work/"), ["work/b.md"]);
        assert_eq!(
            paths(&conn, "lazy path:work/ tag:animals"),
            Vec::<String>::new()
        );
        assert_eq!(paths(&conn, "path:100%"), Vec::<String>::new());
    }

    #[test]
    fn hits_carry_highlighted_snippets_with_their_line() {
        let (_r, conn) = vault("s-snip");
        let hits = search(&conn, "lazy").unwrap();
        let a = hits.iter().find(|h| h.path == "a.md").unwrap();
        assert_eq!(a.title, "a");
        assert_eq!(a.snippets.len(), 1);
        assert_eq!(a.snippets[0].line, 3);
        assert!(a.snippets[0].text.contains("the \u{1}lazy\u{2} dog"));
        let hits = search(&conn, "quick").unwrap();
        let b = hits.iter().find(|h| h.path == "work/b.md").unwrap();
        assert!(b.snippets[0]
            .text
            .contains("\u{1}quick\u{2} note about \u{1}quickly\u{2}"));
        // A filter-only search lists notes without snippets.
        assert!(search(&conn, "tag:work").unwrap()[0].snippets.is_empty());
    }

    #[test]
    fn hits_count_all_matching_lines_beyond_the_snippets_shown() {
        let (root, mut conn) = setup("s-matches");
        write(
            &root,
            "many.md",
            "needle 1\nneedle 2\nneedle 3\nneedle 4\nneedle 5",
        );
        run(&mut conn, &root);
        let hit = &search(&conn, "needle").unwrap()[0];
        assert_eq!(hit.snippets.len(), 3);
        assert_eq!(hit.matches, 5);
        assert_eq!(search(&conn, "tag:none").unwrap().len(), 0);
    }

    #[test]
    fn hits_carry_the_modification_time_in_milliseconds() {
        let (_r, conn) = vault("s-mtime");
        let hits = search(&conn, "lazy").unwrap();
        // A file written just now: after 2020, not in nanoseconds.
        assert!(hits.iter().all(|h| h.modified > 1_577_836_800_000));
        assert!(hits.iter().all(|h| h.modified < 100_000_000_000_000));
    }

    #[test]
    fn long_lines_are_shortened_around_the_match() {
        let (root, mut conn) = setup("s-long");
        write(
            &root,
            "long.md",
            &format!("{} needle {}", "x ".repeat(200), "y ".repeat(200)),
        );
        run(&mut conn, &root);
        let s = &search(&conn, "needle").unwrap()[0].snippets[0];
        assert!(s.text.starts_with('…') && s.text.ends_with('…'));
        assert!(s.text.contains("\u{1}needle\u{2}"));
        assert!(s.text.chars().count() < 250);
    }

    #[test]
    fn searches_2000_notes_quickly() {
        let (root, mut conn) = setup("s-perf");
        for i in 0..2000 {
            write(
                &root,
                &format!("d{}/n{i}.md", i % 20),
                &format!("note {i} common words alpha{} #t{}", i % 50, i % 7),
            );
        }
        run(&mut conn, &root);
        for q in [
            "common",
            "alpha7 tag:t3",
            "\"common words\" path:d3/",
            "tag:t1",
        ] {
            let start = Instant::now();
            let hits = search(&conn, q).unwrap();
            assert!(!hits.is_empty(), "{q}");
            assert!(
                start.elapsed().as_millis() < 100,
                "{q}: {:?}",
                start.elapsed()
            );
        }
    }
}

#[test]
fn notes_by_property_matches_scalars_and_list_members() {
    let (root, mut conn) = setup("by-property");
    write(
        &root,
        "a.md",
        "---\nstatus: Done\nlist: [x, y]\nn: 3\n---\n",
    );
    write(&root, "b.md", "---\nstatus: open\n---\n");
    write(&root, "c.md", "no frontmatter\n");
    run(&mut conn, &root);
    let paths = |key: &str, value: Option<&str>| -> Vec<String> {
        read::notes_by_property(&conn, key, value)
            .unwrap()
            .into_iter()
            .map(|m| m.path)
            .collect()
    };
    assert_eq!(paths("status", None), ["a.md", "b.md"]);
    assert_eq!(paths("STATUS", Some("done")), ["a.md"]);
    assert_eq!(paths("list", Some("y")), ["a.md"]);
    assert_eq!(paths("n", Some("3")), ["a.md"]);
    assert!(paths("list", Some("z")).is_empty());
    assert!(paths("missing", None).is_empty());
}

#[test]
fn notes_by_property_finds_a_highlights_note_by_its_source_key() {
    let (root, mut conn) = setup("by-property-highlights");
    write(
        &root,
        "Emma highlights.md",
        "---\ntype: highlights\nhighlights_of: \"Books:Novels/Emma.epub\"\n---\n",
    );
    write(
        &root,
        "Other.md",
        "---\nhighlights_of: \"Books:Novels/Persuasion.epub\"\n---\n",
    );
    run(&mut conn, &root);
    let found =
        read::notes_by_property(&conn, "highlights_of", Some("Books:Novels/Emma.epub")).unwrap();
    assert_eq!(found.len(), 1);
    assert_eq!(found[0].path, "Emma highlights.md");
    assert_eq!(found[0].value, serde_json::json!("Books:Novels/Emma.epub"));
}

mod workspace_search {
    use super::*;
    use crate::index::search::{parse_query, search_roots, SearchRoot};

    fn root(name: &str, notes: &[(&str, &str)]) -> (Vault, Connection) {
        let (dir, mut conn) = setup(name);
        for (rel, text) in notes {
            write(&dir, rel, text);
        }
        run(&mut conn, &dir);
        (dir, conn)
    }

    fn roots<'a>(list: &'a [(&'a str, &'a str, &'a Connection)]) -> Vec<SearchRoot<'a>> {
        list.iter()
            .map(|(name, path, conn)| SearchRoot { name, path, conn })
            .collect()
    }

    #[test]
    fn root_operand_is_parsed_with_quotes() {
        assert_eq!(parse_query("x root:Wiki").roots, ["wiki"]);
        assert_eq!(parse_query(r#"x root:"My Wiki""#).roots, ["my wiki"]);
        assert_eq!(
            parse_query(r#"root:"My Wiki" x"#).fts.as_deref(),
            Some(r#""x"*"#)
        );
        assert!(parse_query("root:").is_empty());
        assert!(!parse_query("root:a").is_empty());
    }

    #[test]
    fn searches_all_roots_and_names_the_root_of_each_hit() {
        let (a, ca) = root(
            "ws-a",
            &[("One.md", "alpha shared\n"), ("Same.md", "shared")],
        );
        let (b, cb) = root(
            "ws-b",
            &[("Two.md", "beta shared\n"), ("Same.md", "shared")],
        );
        let (pa, pb) = (a.to_string_lossy(), b.to_string_lossy());
        let list = [("Notes", &*pa, &ca), ("Wiki", &*pb, &cb)];
        let hits = search_roots(&roots(&list), "shared").unwrap();
        let found: Vec<(&str, &str)> = hits
            .iter()
            .map(|h| (h.root.as_deref().unwrap(), h.path.as_str()))
            .collect();
        for expected in [
            ("Notes", "One.md"),
            ("Notes", "Same.md"),
            ("Wiki", "Two.md"),
            ("Wiki", "Same.md"),
        ] {
            assert!(found.contains(&expected), "{expected:?} in {found:?}");
        }
        assert_eq!(hits.len(), 4);
        let wiki = hits.iter().find(|h| h.path == "Two.md").unwrap();
        assert_eq!(wiki.root_path.as_deref(), Some(&*pb));
        assert_eq!(wiki.snippets[0].line, 1);
    }

    #[test]
    fn root_filter_keeps_the_named_roots_only() {
        let (a, ca) = root("ws-fa", &[("One.md", "shared")]);
        let (b, cb) = root("ws-fb", &[("Two.md", "shared")]);
        let (pa, pb) = (a.to_string_lossy(), b.to_string_lossy());
        let list = [("Notes", &*pa, &ca), ("My Wiki", &*pb, &cb)];
        let r = roots(&list);
        let only = |q: &str| -> Vec<String> {
            search_roots(&r, q)
                .unwrap()
                .into_iter()
                .map(|h| h.path)
                .collect()
        };
        assert_eq!(only("shared root:notes"), ["One.md"]);
        assert_eq!(only(r#"shared root:"my wiki""#), ["Two.md"]);
        assert_eq!(only("shared root:notes root:wiki").len(), 1);
        assert_eq!(only("root:Notes"), ["One.md"]);
        assert!(only("shared root:missing").is_empty());
    }

    #[test]
    fn the_better_match_wins_across_roots_and_hits_are_capped() {
        let many: Vec<(String, String)> = (0..60)
            .map(|i| (format!("n{i:02}.md"), "needle".to_string()))
            .collect();
        let refs: Vec<(&str, &str)> = many.iter().map(|(a, b)| (a.as_str(), b.as_str())).collect();
        let (a, ca) = root("ws-ca", &refs);
        let (b, cb) = root("ws-cb", &[("Tiny.md", "needle needle needle")]);
        let (pa, pb) = (a.to_string_lossy(), b.to_string_lossy());
        let list = [("A", &*pa, &ca), ("B", &*pb, &cb)];
        let hits = search_roots(&roots(&list), "needle").unwrap();
        assert_eq!(hits.len(), 50);
        assert!(hits.iter().any(|h| h.root.as_deref() == Some("B")));
    }

    #[test]
    fn ten_roots_with_5000_notes_answer_within_150_ms() {
        let mut keep = Vec::new();
        for r in 0..10 {
            let notes: Vec<(String, String)> = (0..500)
                .map(|i| {
                    (
                        format!("dir{}/note-{i}.md", i % 10),
                        format!(
                            "# Note {i}\n\nalpha{i} beta gamma delta word{} shared text\n",
                            i % 7
                        ),
                    )
                })
                .collect();
            let refs: Vec<(&str, &str)> = notes
                .iter()
                .map(|(a, b)| (a.as_str(), b.as_str()))
                .collect();
            keep.push(root(&format!("ws-perf{r}"), &refs));
        }
        let names: Vec<String> = (0..10).map(|i| format!("Root {i}")).collect();
        let paths: Vec<String> = keep
            .iter()
            .map(|(p, _)| p.to_string_lossy().into_owned())
            .collect();
        let list: Vec<(&str, &str, &Connection)> = keep
            .iter()
            .enumerate()
            .map(|(i, (_, c))| (names[i].as_str(), paths[i].as_str(), c))
            .collect();
        let r = roots(&list);
        for query in ["shared", "word3 gamma", "alpha42", "tag:#none shared"] {
            let start = Instant::now();
            let hits = search_roots(&r, query).unwrap();
            let took = start.elapsed();
            assert!(
                took.as_millis() < 150,
                "`{query}` took {took:?} for {} hits",
                hits.len()
            );
        }
        assert_eq!(search_roots(&r, "shared").unwrap().len(), 50);
    }
}

#[test]
fn a_root_operand_alone_selects_nothing_in_a_single_vault() {
    let (root, mut conn) = setup("root-alone");
    write(&root, "A.md", "text");
    run(&mut conn, &root);
    assert!(crate::index::search::search(&conn, "root:Wiki")
        .unwrap()
        .is_empty());
}

#[test]
fn link_notes_lists_the_urls_of_link_notes_only() {
    let (root, mut conn) = setup("link-notes");
    write(
        &root,
        "Links/a.md",
        "---\ntype: link\nurl: https://a.example/\n---\n",
    );
    write(&root, "Links/b.md", "---\ntype: link\n---\n");
    write(
        &root,
        "Notes/c.md",
        "---\ntype: note\nurl: https://c.example/\n---\n",
    );
    write(
        &root,
        "archive/d.md",
        "---\ntype: link\nurl: https://d.example/\n---\n",
    );
    run(&mut conn, &root);
    let all = health::link_notes(&conn, &[]).unwrap();
    let pairs: Vec<(&str, &str)> = all
        .iter()
        .map(|l| (l.path.as_str(), l.url.as_str()))
        .collect();
    assert_eq!(
        pairs,
        [
            ("Links/a.md", "https://a.example/"),
            ("archive/d.md", "https://d.example/")
        ]
    );
    let left = health::link_notes(&conn, &["archive".to_string()]).unwrap();
    assert_eq!(left.len(), 1);
}

mod highlight_files {
    use super::*;
    use crate::highlights::{self, Kind, NewHighlight};
    use crate::index::watch::{apply_changes, map_events};

    fn add(root: &Path, quote: &str, comment: &str) -> highlights::Highlight {
        highlights::add(
            root,
            NewHighlight {
                kind: Some(Kind::Epub),
                root: "Books".into(),
                path: "Novels/Emma.epub".into(),
                cfi: Some("epubcfi(/6/4)".into()),
                quote: quote.into(),
                comment: comment.into(),
                ..NewHighlight::default()
            },
        )
        .unwrap()
    }

    fn file_of(root: &Path, id: &str) -> String {
        let dir = fs::read_dir(root.join(".nixe/highlights"))
            .unwrap()
            .next()
            .unwrap()
            .unwrap();
        let name = dir.file_name().to_string_lossy().into_owned();
        format!(".nixe/highlights/{name}/{id}.md")
    }

    fn search(conn: &Connection, q: &str) -> Vec<SearchHit> {
        crate::index::search::search(conn, q).unwrap()
    }

    #[test]
    fn a_highlight_is_found_by_its_quote_and_comment_and_names_its_source() {
        let (root, mut conn) = setup("hl-search");
        write(&root, "Note.md", "# Note\nplain");
        let h = add(&root, "Handsome, clever and rich", "remember the zeppelin");
        run(&mut conn, &root);
        let path = file_of(&root, &h.id);

        for q in ["clever", "zeppelin"] {
            let hits = search(&conn, q);
            assert_eq!(hits.len(), 1, "{q}");
            assert_eq!(hits[0].path, path);
            assert_eq!(hits[0].title, "Emma.epub");
            let r = hits[0].highlight.as_ref().unwrap();
            assert_eq!(
                (
                    r.id.as_str(),
                    r.kind.as_str(),
                    r.root.as_str(),
                    r.path.as_str()
                ),
                (h.id.as_str(), "epub", "Books", "Novels/Emma.epub")
            );
        }
        // an ordinary note has no highlight
        assert!(search(&conn, "plain")[0].highlight.is_none());
    }

    #[test]
    fn a_highlight_is_in_no_note_list_link_tag_or_report() {
        let (root, mut conn) = setup("hl-hidden");
        write(&root, "Note.md", "# Note\nplain");
        let h = add(&root, "A quote with #quotetag", "see [[Note]] and Note");
        run(&mut conn, &root);
        let path = file_of(&root, &h.id);
        assert!(read::note_meta(&conn, &path).unwrap().is_some());

        assert_eq!(read::note_count(&conn).unwrap(), 1);
        let notes: Vec<String> = read::notes(&conn)
            .unwrap()
            .into_iter()
            .map(|n| n.path)
            .collect();
        assert_eq!(notes, ["Note.md"]);
        assert!(read::notes_filtered(&conn, &[], "")
            .unwrap()
            .iter()
            .all(|n| n.path == "Note.md"));
        assert!(read::backlinks(&conn, "Note.md").unwrap().is_empty());
        assert!(read::unlinked_mentions(&conn, "Note.md")
            .unwrap()
            .is_empty());
        assert!(read::tags(&conn).unwrap().is_empty());
        assert!(read::notes_by_property(&conn, "type", Some("highlight"))
            .unwrap()
            .is_empty());
        let report = health::plain_report(&conn).unwrap();
        assert!(report.broken_links.is_empty());
        assert!(report.orphans.iter().all(|n| n.path == "Note.md"));
        assert!(report.duplicates.is_empty());
        let base = read::base_notes(&conn).unwrap();
        assert!(base.notes.iter().all(|n| !n.path.starts_with(".nixe")));
    }

    #[test]
    fn links_tags_and_properties_of_a_highlight_left_by_an_older_index_stay_hidden() {
        let (root, mut conn) = setup("hl-stale");
        write(&root, "Note.md", "# Note\nplain");
        let h = add(&root, "A quote", "c");
        run(&mut conn, &root);
        let path = file_of(&root, &h.id);
        let id: i64 = conn
            .query_row("SELECT id FROM notes WHERE path = ?1", [&path], |r| {
                r.get(0)
            })
            .unwrap();
        conn.execute(
            "INSERT INTO links (source_id, target, kind, line, context, resolved) VALUES (?1, 'Note', 'link', 1, 'c', 'Note.md')",
            [id],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO links (source_id, target, kind, line, context, resolved) VALUES (?1, 'Gone', 'link', 1, 'c', NULL)",
            [id],
        )
        .unwrap();
        conn.execute("INSERT INTO tags VALUES (?1, 'old', 'old')", [id])
            .unwrap();
        conn.execute(
            "INSERT INTO properties (note_id, key, type, value) VALUES (?1, 'type', 'text', '\"highlight\"')",
            [id],
        )
        .unwrap();

        assert!(read::backlinks(&conn, "Note.md").unwrap().is_empty());
        assert!(read::tags(&conn).unwrap().is_empty());
        assert!(read::notes_by_property(&conn, "type", None)
            .unwrap()
            .is_empty());
        assert!(health::plain_report(&conn).unwrap().broken_links.is_empty());
    }

    #[test]
    fn the_path_of_a_hit_names_the_highlight_for_read_note() {
        let (root, mut conn) = setup("hl-path");
        write(&root, "Note.md", "# Note");
        let h = add(&root, "a quote about zeppelins", "my comment");
        run(&mut conn, &root);
        let hit = &search(&conn, "zeppelins")[0];
        assert_eq!(crate::cli::note_path(&conn, &hit.path).unwrap(), hit.path);
        // a highlight file that is not indexed is no note
        let other = hit.path.replace(&h.id, "20200101T000000Z-aaaaaa");
        assert!(crate::cli::note_path(&conn, &other).is_err());
        let text = fs::read_to_string(root.join(&hit.path)).unwrap();
        assert!(text.contains("a quote about zeppelins") && text.contains("my comment"));
        assert!(text.contains("Novels/Emma.epub"));
    }

    #[test]
    fn the_watcher_follows_a_new_changed_and_removed_highlight() {
        let (root, mut conn) = setup("hl-watch");
        write(&root, "Note.md", "# Note");
        run(&mut conn, &root);
        let apply = |conn: &mut Connection, rels: &[&str]| {
            let raw: Vec<PathBuf> = rels.iter().map(|r| root.join(r)).collect();
            let changes = map_events(conn, &root, &raw).unwrap();
            apply_changes(conn, &root, &changes).unwrap();
        };

        let h = add(&root, "a quote about zeppelins", "");
        let path = file_of(&root, &h.id);
        apply(&mut conn, &[&path]);
        assert_eq!(search(&conn, "zeppelins").len(), 1);

        highlights::set_comment(&root, &h.id, "now about dirigibles").unwrap();
        apply(&mut conn, &[&path]);
        assert_eq!(search(&conn, "dirigibles").len(), 1);

        highlights::remove(&root, &h.id).unwrap();
        apply(&mut conn, &[&path]);
        assert!(search(&conn, "zeppelins").is_empty());
        assert!(search(&conn, "dirigibles").is_empty());
        assert_eq!(run(&mut conn, &root), ScanSummary::default());
    }

    #[test]
    fn a_gitignored_nixe_folder_has_no_highlights_in_the_index() {
        let (root, mut conn) = setup("hl-ignored");
        write(&root, ".gitignore", ".nixe/\n");
        write(&root, "Note.md", "# Note");
        add(&root, "ignored zeppelin", "");
        run(&mut conn, &root);
        assert!(search(&conn, "zeppelin").is_empty());
    }
}

#[test]
fn properties_lists_names_with_counts_and_types_and_a_folder_limits_them() {
    let (root, mut conn) = setup("properties");
    write(
        &root,
        "a.md",
        "---\nStatus: Done\nrating: 3\ndone: true\nwhen: 2026-01-02\nlist: [x, y]\n---\n",
    );
    write(
        &root,
        "sub/b.md",
        "---\nstatus: open\nrating: high\nlist: [x]\n---\n",
    );
    write(&root, "sub/deep/c.md", "---\nstatus: Done\n---\n");
    write(&root, "other/d.md", "---\nstatus: Done\n---\n");
    write(&root, "e.md", "no frontmatter\n");
    run(&mut conn, &root);
    let all: Vec<(String, usize, String)> = read::properties(&conn, None)
        .unwrap()
        .into_iter()
        .map(|p| (p.name, p.count, p.kind))
        .collect();
    let row = |n: &str, c: usize, k: &str| (n.to_string(), c, k.to_string());
    assert_eq!(
        all,
        [
            row("Status", 4, "text"),
            row("list", 2, "list"),
            row("rating", 2, "text"),
            row("done", 1, "checkbox"),
            row("when", 1, "date"),
        ]
    );
    let sub: Vec<(String, usize)> = read::properties(&conn, Some("sub"))
        .unwrap()
        .into_iter()
        .map(|p| (p.name, p.count))
        .collect();
    assert_eq!(
        sub,
        [
            ("status".to_string(), 2),
            ("list".to_string(), 1),
            ("rating".to_string(), 1)
        ]
    );
    assert!(read::properties(&conn, Some("su")).unwrap().is_empty());
}

#[test]
fn property_values_are_counted_per_note_most_used_first() {
    let (root, mut conn) = setup("property-values");
    write(&root, "a.md", "---\nstatus: Done\nlist: [x, y]\n---\n");
    write(&root, "sub/b.md", "---\nSTATUS: Done\nlist: [x]\n---\n");
    write(&root, "sub/c.md", "---\nstatus: open\nn: 3\n---\n");
    run(&mut conn, &root);
    let values = |name: &str, folder: Option<&str>| -> Vec<(String, usize)> {
        read::property_values(&conn, name, folder)
            .unwrap()
            .into_iter()
            .map(|v| (v.value, v.count))
            .collect()
    };
    assert_eq!(
        values("status", None),
        [("Done".to_string(), 2), ("open".to_string(), 1)]
    );
    assert_eq!(
        values("list", None),
        [("x".to_string(), 2), ("y".to_string(), 1)]
    );
    assert_eq!(values("n", None), [("3".to_string(), 1)]);
    assert_eq!(values("status", Some("sub")).len(), 2);
    assert!(values("missing", None).is_empty());
}

#[test]
fn property_values_stop_at_200() {
    let (root, mut conn) = setup("property-values-cap");
    for i in 0..230 {
        write(&root, &format!("n{i}.md"), &format!("---\nk: v{i}\n---\n"));
    }
    run(&mut conn, &root);
    assert_eq!(read::property_values(&conn, "k", None).unwrap().len(), 200);
}

mod tasks_of_the_vault {
    use super::*;
    use crate::index::tasks::{tasks, TaskFilter};
    use crate::index::watch::{apply_changes, ChangeKind, VaultChange};

    fn all(conn: &Connection) -> Vec<String> {
        let filter = TaskFilter {
            done: true,
            ..Default::default()
        };
        tasks(conn, &filter, None)
            .unwrap()
            .into_iter()
            .map(|t| format!("{}:{} {}", t.path, t.line, t.text))
            .collect()
    }

    /// Rows of the table itself, also those that a list would not show.
    fn count(conn: &Connection) -> i64 {
        conn.query_row("SELECT COUNT(*) FROM tasks", [], |r| r.get(0))
            .unwrap()
    }

    #[test]
    fn a_note_that_changes_moves_or_goes_updates_its_tasks() {
        let (root, mut conn) = setup("tasks-scan");
        write(&root, "a.md", "- [ ] one\n- [x] two");
        run(&mut conn, &root);
        assert_eq!(all(&conn), ["a.md:1 one", "a.md:2 two"]);
        write(&root, "a.md", "# New\n\n- [ ] three and more");
        run(&mut conn, &root);
        assert_eq!(all(&conn), ["a.md:3 three and more"]);
        fs::create_dir(root.join("b")).unwrap();
        fs::rename(root.join("a.md"), root.join("b/c.md")).unwrap();
        run(&mut conn, &root);
        assert_eq!(all(&conn), ["b/c.md:3 three and more"]);
        fs::remove_file(root.join("b/c.md")).unwrap();
        run(&mut conn, &root);
        assert_eq!(count(&conn), 0);
    }

    #[test]
    fn the_watcher_updates_the_tasks() {
        let (root, mut conn) = setup("tasks-watch");
        write(&root, "a.md", "- [ ] one");
        run(&mut conn, &root);
        let mut apply = |kind, path: &str, from: Option<&str>| {
            let change = VaultChange {
                kind,
                path: path.into(),
                from: from.map(Into::into),
            };
            apply_changes(&mut conn, &root, &[change]).unwrap();
            assert_eq!(count(&conn) as usize, all(&conn).len());
            all(&conn)
        };
        write(&root, "a.md", "- [ ] two");
        assert_eq!(apply(ChangeKind::Modify, "a.md", None), ["a.md:1 two"]);
        fs::rename(root.join("a.md"), root.join("b.md")).unwrap();
        assert_eq!(
            apply(ChangeKind::Rename, "b.md", Some("a.md")),
            ["b.md:1 two"]
        );
        fs::remove_file(root.join("b.md")).unwrap();
        assert!(apply(ChangeKind::Remove, "b.md", None).is_empty());
    }

    #[test]
    fn an_index_of_the_old_schema_gets_its_tasks() {
        let base = temp_dir("tasks-old");
        let root = base.join("vault");
        write(&root, "a.md", "- [ ] one");
        let db = base.join("index/v.sqlite");
        {
            let mut conn = open(&db).unwrap();
            run(&mut conn, &root);
            conn.execute_batch("DROP TABLE tasks").unwrap();
            conn.pragma_update(None, "user_version", 4).unwrap();
        }
        let mut conn = open(&db).unwrap();
        run(&mut conn, &root);
        assert_eq!(all(&conn), ["a.md:1 one"]);
    }

    #[test]
    fn a_failed_scan_leaves_notes_and_tasks_as_they_were() {
        let (root, mut conn) = setup("tasks-atomic");
        write(&root, "a.md", "- [ ] one");
        run(&mut conn, &root);
        conn.execute_batch(
            "CREATE TRIGGER fail BEFORE INSERT ON tasks WHEN NEW.text = 'bad'
             BEGIN SELECT RAISE(ABORT, 'no'); END",
        )
        .unwrap();
        write(&root, "a.md", "- [ ] changed\n- [ ] bad");
        write(&root, "b.md", "- [ ] new\n- [ ] bad");
        assert!(scan(&mut conn, &root, |_| {}).is_err());
        assert_eq!(all(&conn), ["a.md:1 one"]);
        assert_eq!(count(&conn), 1);
        assert_eq!(read::notes(&conn).unwrap().len(), 1);
        conn.execute_batch("DROP TRIGGER fail").unwrap();
        run(&mut conn, &root);
        assert_eq!(count(&conn), 4);
    }

    #[test]
    fn highlight_files_hold_no_tasks() {
        let (root, mut conn) = setup("tasks-highlights");
        write(&root, ".nixe/highlights/a.md", "- [ ] no");
        write(&root, "a.md", "- [ ] yes");
        run(&mut conn, &root);
        let highlight = read::note_meta(&conn, ".nixe/highlights/a.md").unwrap();
        assert!(highlight.is_some(), "the file is indexed");
        assert_eq!(count(&conn), 1);
    }
}

mod mind_map_tree {
    use super::*;
    use crate::index::mind_map::{build, MindMap, Node, NodeKind, Start};
    use crate::index::search::SearchRoot;

    fn indexed(name: &str, files: &[(&str, &str)]) -> (Vault, Connection) {
        let (root, mut conn) = setup(name);
        for (path, text) in files {
            write(&root, path, text);
        }
        run(&mut conn, &root);
        (root, conn)
    }

    fn roots(conn: &Connection) -> [SearchRoot<'_>; 1] {
        [SearchRoot {
            name: "Notes",
            path: "/notes",
            conn,
        }]
    }

    fn note(path: &str) -> Start {
        Start::Note {
            root: "/notes".into(),
            path: path.into(),
        }
    }

    fn tree(conn: &Connection, start: Start, depth: u32) -> MindMap {
        build(&roots(conn), &start, depth).unwrap()
    }

    /// `label(child,child)`; a heading carries a `#`.
    fn shape(node: &Node) -> String {
        let mark = if node.kind == NodeKind::Heading {
            "#"
        } else {
            ""
        };
        let children: Vec<String> = node.children.iter().map(shape).collect();
        if children.is_empty() {
            format!("{mark}{}", node.label)
        } else {
            format!("{mark}{}({})", node.label, children.join(","))
        }
    }

    fn count(node: &Node) -> usize {
        1 + node.children.iter().map(count).sum::<usize>()
    }

    const CYCLE: &[(&str, &str)] = &[
        (
            "Start.md",
            "# One\n\n## Two\n\n### Three\n\n#### Four\n\n## Five\n\n\
             [[Out]] ![[image.png]] [[Nowhere]] [[Out]] [[Start]]\n",
        ),
        ("Out.md", "# Not shown\n\n[[Far]]"),
        ("Back.md", "[[Start]]"),
        ("Far.md", "[[Farther]]"),
        // Closes the cycle Start -> Out -> Far -> Farther -> Start.
        ("Farther.md", "text"),
        ("image.png", "png"),
        (".nixe/highlights/h1.md", "[[Start]]"),
    ];

    #[test]
    fn grows_from_a_note_level_by_level_and_the_same_on_every_call() {
        let (_root, conn) = indexed("mm-cycle", CYCLE);
        let headings = "#One(#Two(#Three),#Five)";
        for (depth, notes) in [
            (1, "Out,Back"),
            (2, "Out(Far),Back"),
            (3, "Out(Far(Farther)),Back"),
        ] {
            let map = tree(&conn, note("Start.md"), depth);
            assert_eq!(shape(&map.root), format!("Start({headings},{notes})"));
            assert!(!map.truncated);
            assert_eq!(map, tree(&conn, note("Start.md"), depth));
        }
    }

    #[test]
    fn a_node_names_its_note_and_heading() {
        let (_root, conn) = indexed("mm-fields", CYCLE);
        let json = serde_json::to_value(tree(&conn, note("Start.md"), 1)).unwrap();
        assert_eq!(json["truncated"], false);
        assert_eq!(json["root"]["kind"], "note");
        assert_eq!(json["root"]["rootPath"], "/notes");
        assert_eq!(json["root"]["path"], "Start.md");
        assert_eq!(json["root"]["heading"], serde_json::Value::Null);
        let heading = &json["root"]["children"][0];
        assert_eq!(heading["kind"], "heading");
        assert_eq!(heading["heading"], "One");
        assert_eq!(heading["path"], "Start.md");
        let start: Start =
            serde_json::from_str(r#"{"note":{"root":"/notes","path":"a.md"}}"#).unwrap();
        assert_eq!(start, note("a.md"));
        let start: Start = serde_json::from_str(r##"{"query":"tag:#x"}"##).unwrap();
        assert_eq!(start, Start::Query("tag:#x".into()));
    }

    #[test]
    fn a_note_appears_once_at_its_smaller_depth() {
        let (_root, conn) = indexed(
            "mm-twice",
            &[
                ("a.md", "[[b]] [[c]]"),
                ("b.md", "[[d]] [[c]]"),
                ("c.md", "text"),
                ("d.md", "[[c]]"),
            ],
        );
        assert_eq!(shape(&tree(&conn, note("a.md"), 3).root), "a(b(d),c)");
    }

    #[test]
    fn a_query_is_the_topic_of_its_hits() {
        let (_root, conn) = indexed(
            "mm-query",
            &[
                ("a.md", "#x [[other]]"),
                ("b.md", "#x [[a]]"),
                ("other.md", "text"),
                (".nixe/highlights/h1.md", "#x"),
            ],
        );
        let map = tree(&conn, Start::Query("tag:#x".into()), 1);
        assert_eq!(shape(&map.root), "tag:#x(a,b)");
        assert_eq!(map.root.kind, NodeKind::Topic);
        assert_eq!(map.root.path, None);
        let map = tree(&conn, Start::Query("tag:#x".into()), 2);
        assert_eq!(shape(&map.root), "tag:#x(a(other),b)");

        let map = tree(&conn, Start::Query("nothing".into()), 4);
        assert_eq!(shape(&map.root), "nothing");
        assert!(!map.truncated);
    }

    #[test]
    fn a_node_takes_20_notes() {
        let links: String = (0..21).map(|i| format!("[[n{i:02}]] ")).collect();
        let mut files = vec![("hub.md".to_string(), links)];
        files.extend((0..21).map(|i| (format!("n{i:02}.md"), "[[n20]]".to_string())));
        let files: Vec<(&str, &str)> = files.iter().map(|(p, t)| (&**p, &**t)).collect();
        let (_root, conn) = indexed("mm-wide", &files);

        // `n20` is left out at depth 1 and does not come back below `n00`.
        let map = tree(&conn, note("hub.md"), 2);
        assert!(map.truncated);
        assert_eq!(map.root.children.len(), 20);
        assert_eq!(count(&map.root), 21);
    }

    #[test]
    fn a_tree_takes_200_nodes() {
        let mut files = vec![(
            "hub.md".to_string(),
            (0..15).map(|i| format!("[[m{i:02}]] ")).collect(),
        )];
        for i in 0..15 {
            let links = (0..15).map(|j| format!("[[l{i:02}-{j:02}]] ")).collect();
            files.push((format!("m{i:02}.md"), links));
            files.extend((0..15).map(|j| (format!("l{i:02}-{j:02}.md"), String::new())));
        }
        let files: Vec<(&str, &str)> = files.iter().map(|(p, t)| (&**p, &**t)).collect();
        let (_root, conn) = indexed("mm-full", &files);

        assert!(!tree(&conn, note("hub.md"), 1).truncated);
        let map = tree(&conn, note("hub.md"), 2);
        assert!(map.truncated);
        assert_eq!(count(&map.root), 200);
    }

    #[test]
    fn in_a_workspace_a_note_stays_in_its_root_and_a_query_covers_all() {
        let (_a, first) = indexed("mm-ws-a", &[("a.md", "shared [[b]]"), ("b.md", "text")]);
        let (_b, second) = indexed("mm-ws-b", &[("a.md", "shared [[c]]"), ("c.md", "text")]);
        let roots = [
            SearchRoot {
                name: "A",
                path: "/a",
                conn: &first,
            },
            SearchRoot {
                name: "B",
                path: "/b",
                conn: &second,
            },
        ];
        let start = Start::Note {
            root: "/b".into(),
            path: "a.md".into(),
        };
        let map = build(&roots, &start, 4).unwrap();
        assert_eq!(shape(&map.root), "a(c)");
        assert_eq!(map.root.children[0].root_path.as_deref(), Some("/b"));

        let map = build(&roots, &Start::Query("shared".into()), 2).unwrap();
        let hits: Vec<(&str, String)> = map
            .root
            .children
            .iter()
            .map(|n| (n.root_path.as_deref().unwrap(), shape(n)))
            .collect();
        assert_eq!(hits, [("/a", "a(b)".into()), ("/b", "a(c)".into())]);
    }

    #[test]
    fn an_unknown_note_root_or_depth_is_an_error() {
        let (_root, conn) = indexed("mm-unknown", CYCLE);
        let roots = roots(&conn);
        for path in ["Nope.md", "image.png", ".nixe/highlights/h1.md"] {
            let error = build(&roots, &note(path), 1).unwrap_err();
            assert!(error.contains("no such note"), "{error}");
        }
        let elsewhere = Start::Note {
            root: "/other".into(),
            path: "Start.md".into(),
        };
        assert!(build(&roots, &elsewhere, 1).is_err());
        assert!(build(&roots, &note("Start.md"), 0).is_err());
        assert!(build(&roots, &note("Start.md"), 5).is_err());
    }
}

mod vault_graph {
    use super::*;
    use crate::index::graph::{graph, join, Graph, NodeKind};
    use crate::index::search::{matching_notes, search, SearchRoot};

    /// The path of a node, or `?target` for an unresolved one.
    fn name(g: &Graph, i: usize) -> String {
        let n = &g.nodes[i];
        n.path.clone().unwrap_or_else(|| format!("?{}", n.title))
    }

    fn nodes(g: &Graph) -> Vec<(String, NodeKind)> {
        let mut out: Vec<_> = (0..g.nodes.len())
            .map(|i| (name(g, i), g.nodes[i].kind))
            .collect();
        out.sort_by(|a, b| a.0.cmp(&b.0));
        out
    }

    fn edges(g: &Graph) -> Vec<(String, String)> {
        let mut out: Vec<_> = g
            .edges
            .iter()
            .map(|&[s, t]| (name(g, s), name(g, t)))
            .collect();
        out.sort();
        out
    }

    fn pair(a: &str, b: &str) -> (String, String) {
        (a.into(), b.into())
    }

    #[test]
    fn holds_the_notes_linked_files_and_unresolved_targets() {
        let (root, mut conn) = setup("g-all");
        write(
            &root,
            "a.md",
            "---\ntags: [one]\n---\n[[b]] ![[c]] [md](d.md) [[b|again]] [[a]] [[#Here]] #two\n\
             [[Missing]] ![[pic.png]] [[Twin]]\n",
        );
        write(&root, "b.md", "[[a]] [[Missing]]");
        write(&root, "c.md", "");
        write(&root, "d.md", "");
        write(&root, "orphan.md", "");
        write(&root, "x/Twin.md", "");
        write(&root, "y/Twin.md", "");
        write(&root, "assets/pic.png", "png");
        write(&root, "assets/unused.png", "png");
        run(&mut conn, &root);

        let g = graph(&conn).unwrap();
        use NodeKind::{Attachment, Note, Unresolved};
        let expected: Vec<(String, NodeKind)> = [
            ("?Missing", Unresolved),
            ("?Twin", Unresolved),
            ("a.md", Note),
            ("assets/pic.png", Attachment),
            ("b.md", Note),
            ("c.md", Note),
            ("d.md", Note),
            ("orphan.md", Note),
            ("x/Twin.md", Note),
            ("y/Twin.md", Note),
        ]
        .map(|(p, k)| (p.to_string(), k))
        .into();
        assert_eq!(nodes(&g), expected);
        assert_eq!(
            edges(&g),
            vec![
                pair("a.md", "?Missing"),
                pair("a.md", "?Twin"),
                pair("a.md", "assets/pic.png"),
                pair("a.md", "b.md"),
                pair("a.md", "c.md"),
                pair("a.md", "d.md"),
                pair("b.md", "?Missing"),
                pair("b.md", "a.md"),
            ]
        );
        let node = |path: &str| {
            g.nodes
                .iter()
                .find(|n| n.path.as_deref() == Some(path))
                .unwrap()
        };
        assert_eq!(node("a.md").title, "a");
        assert_eq!(node("a.md").tags, ["one", "two"]);
        assert_eq!(node("assets/pic.png").title, "pic.png");
    }

    #[test]
    fn leaves_out_highlight_files_and_dot_folders() {
        let (root, mut conn) = setup("g-hidden");
        write(
            &root,
            "a.md",
            "[[.nixe/highlights/h]] [[.agents/s]] ![[.assets/p.png]] [gone](.agents/gone.md)",
        );
        write(&root, ".nixe/highlights/h.md", "[[a]] [[Nowhere]] word");
        write(&root, ".agents/s.md", "[[a]] [[Elsewhere]] word");
        write(&root, ".assets/p.png", "png");
        run(&mut conn, &root);

        let g = graph(&conn).unwrap();
        assert_eq!(nodes(&g), vec![("a.md".to_string(), NodeKind::Note)]);
        assert!(g.edges.is_empty());
        let roots = [SearchRoot {
            name: "v",
            path: "/v",
            conn: &conn,
        }];
        assert!(matching_notes(&roots, "word").unwrap().is_empty());
    }

    #[test]
    fn keeps_the_roots_apart() {
        let (one, mut first) = setup("g-root-one");
        let (two, mut second) = setup("g-root-two");
        for (root, conn) in [(&one, &mut first), (&two, &mut second)] {
            write(root, "a.md", "[[b]] [[Missing]] word");
            write(root, "b.md", "");
            run(conn, root);
        }
        let roots = [
            SearchRoot {
                name: "One",
                path: "/one",
                conn: &first,
            },
            SearchRoot {
                name: "Two",
                path: "/two",
                conn: &second,
            },
        ];
        let g = join(&roots).unwrap();
        assert_eq!(g.roots[1].name, "Two");
        assert_eq!(g.roots[1].path, "/two");
        let a: Vec<usize> = g
            .nodes
            .iter()
            .filter(|n| n.path.as_deref() == Some("a.md"))
            .map(|n| n.root)
            .collect();
        assert_eq!(a, [0, 1]);
        assert_eq!(g.nodes.len(), 6);
        assert_eq!(g.edges.len(), 4);
        for &[s, t] in &g.edges {
            assert_eq!(g.nodes[s].root, g.nodes[t].root);
        }

        let matched = |q: &str| -> Vec<(usize, String)> {
            matching_notes(&roots, q)
                .unwrap()
                .into_iter()
                .map(|m| (m.root, m.path))
                .collect()
        };
        assert_eq!(
            matched("word"),
            [(0, "a.md".to_string()), (1, "a.md".to_string())]
        );
        assert_eq!(matched("word root:two"), [(1, "a.md".to_string())]);
        assert!(matched("  ").is_empty());
    }

    #[test]
    fn matches_every_note_while_the_search_stops_at_its_limit() {
        let (root, mut conn) = setup("g-unlimited");
        for i in 0..60 {
            write(&root, &format!("d/n{i}.md"), "common words #t");
        }
        write(&root, "other.md", "nothing");
        run(&mut conn, &root);
        let roots = [SearchRoot {
            name: "v",
            path: "/v",
            conn: &conn,
        }];
        for q in ["common", "tag:t", "path:d/", "\"common words\""] {
            assert_eq!(matching_notes(&roots, q).unwrap().len(), 60, "{q}");
            assert_eq!(search(&conn, q).unwrap().len(), 50, "{q}");
        }
    }

    #[test]
    fn reads_5000_notes_with_15000_links_quickly() {
        let (root, mut conn) = setup("g-perf");
        for i in 0..5000 {
            let links: String = (1..=3)
                .map(|k| format!("[[n{}]] ", (i + k) % 5000))
                .collect();
            write(&root, &format!("d{}/n{i}.md", i % 20), &links);
        }
        run(&mut conn, &root);
        let start = Instant::now();
        let g = graph(&conn).unwrap();
        let elapsed = start.elapsed();
        assert_eq!((g.nodes.len(), g.edges.len()), (5000, 15000));
        assert!(elapsed.as_millis() < 1000, "{elapsed:?}");
    }
}
