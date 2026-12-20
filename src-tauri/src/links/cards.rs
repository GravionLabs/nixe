//! What the cards of the Links view need from the core (#679): which link notes have reader text,
//! and opening an archive file of a note with the application of the system.

use crate::command_error::CommandError;
use std::path::{Path, PathBuf};

use rusqlite::Connection;

use super::ARCHIVE_DIR;
use crate::index::read;

/// The extensions of the archive files a clip writes.
const ARCHIVE_EXTENSIONS: &[&str] = &["html", "png", "pdf", "jpg", "jpeg", "gif", "webp"];

/// Whether the note has text below its `## Archive` heading.
pub(super) fn has_reader_text(text: &str) -> bool {
    let mut lines = text.lines();
    lines.any(|line| line.trim_end() == "## Archive") && lines.any(|line| !line.trim().is_empty())
}

/// The paths (vault-relative, sorted) of the `type: link` notes with reader text, from the index.
pub fn reader_notes(conn: &Connection) -> rusqlite::Result<Vec<String>> {
    let mut body = conn.prepare(
        "SELECT f.body FROM notes n JOIN notes_fts f ON f.rowid = n.id WHERE n.path = ?1",
    )?;
    let mut out = std::collections::BTreeSet::new();
    for note in read::notes_by_property(conn, "type", Some("link"))? {
        let text: String = body.query_row([&note.path], |r| r.get(0))?;
        if has_reader_text(&text) {
            out.insert(note.path);
        }
    }
    Ok(out.into_iter().collect())
}

/// The file `file` of the archive of `note` (vault-relative) below `root`. The name comes from
/// the frontmatter, so only `.archive/<name>.<html|png|pdf|jpg|jpeg|gif|webp>` next to the note is accepted, and
/// it must stay in the vault after links are followed.
pub fn archive_path(root: &Path, note: &str, file: &str) -> Result<PathBuf, String> {
    let refused = || format!("{file}: not an archive file of {note}");
    let name = file
        .strip_prefix(ARCHIVE_DIR)
        .and_then(|rest| rest.strip_prefix('/'))
        .filter(|name| !name.contains(['/', '\\']))
        .ok_or_else(refused)?;
    let known = Path::new(name)
        .extension()
        .and_then(|e| e.to_str())
        .is_some_and(|e| ARCHIVE_EXTENSIONS.contains(&e));
    if !known {
        return Err(refused());
    }
    let root = dunce::canonicalize(root).map_err(|e| format!("{}: {e}", root.display()))?;
    let folder = root.join(note);
    let folder = folder.parent().ok_or_else(refused)?;
    let path = dunce::canonicalize(folder.join(ARCHIVE_DIR).join(name))
        .map_err(|e| format!("{file}: {e}"))?;
    // A link may not lead out of the vault, and not to a file of another kind.
    if !path.starts_with(&root) || path.extension() != Path::new(name).extension() {
        return Err(refused());
    }
    Ok(path)
}

/// Opens an archive file of a link note with the application of the system, by the rule of any
/// file: a page asks first, as the vault may have brought it.
#[tauri::command]
pub async fn open_link_archive(
    app: tauri::AppHandle,
    root: String,
    note: String,
    file: String,
) -> Result<(), CommandError> {
    use tauri::Manager;
    app.state::<crate::access::Access>()
        .folder(Path::new(&root))?;
    let path = archive_path(Path::new(&root), &note, &file)?;
    crate::commands::access::open_checked(&app, &path, &file).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::index;
    use crate::test_dir::TestDir;

    #[test]
    fn a_planted_html_archive_asks_and_a_screenshot_opens() {
        let root = vault(&[
            ("Links/.archive/A.html", "<!doctype html><script></script>"),
            ("Links/.archive/A.png", "x"),
            ("Links/A.md", ""),
        ]);
        let rule = |file| {
            let path = archive_path(&root, "Links/A.md", file).unwrap();
            crate::open::open_rule(&path)
        };
        assert_eq!(rule(".archive/A.html"), crate::open::OpenRule::Ask);
        assert_eq!(rule(".archive/A.png"), crate::open::OpenRule::Open);
    }

    #[test]
    fn the_names_of_clipped_files_are_accepted() {
        let root = vault(&[("Links/.archive/A.file.webp", "x"), ("Links/A.md", "")]);
        assert!(archive_path(&root, "Links/A.md", ".archive/A.file.webp").is_ok());
        assert!(archive_path(&root, "Links/A.md", ".archive/A.file.exe").is_err());
        // An SVG file can carry script, and the browser would run it.
        assert!(archive_path(&root, "Links/A.md", ".archive/A.file.svg").is_err());
    }

    fn vault(files: &[(&str, &str)]) -> TestDir {
        let root = TestDir::nested("nixe-cards-", "vault");
        for (name, text) in files {
            let path = root.join(name);
            std::fs::create_dir_all(path.parent().unwrap()).unwrap();
            std::fs::write(path, text).unwrap();
        }
        root
    }

    #[test]
    fn reader_text_is_what_follows_the_archive_heading() {
        assert!(has_reader_text("## Notes\n\n## Archive\n\n# Title\n"));
        assert!(has_reader_text("## Archive\r\n\r\ntext"));
        assert!(!has_reader_text("## Notes\n\n## Archive\n\n  \n"));
        assert!(!has_reader_text("## Notes\n\ntext\n"));
        assert!(!has_reader_text("### Archive\n\ntext\n"));
        assert!(!has_reader_text(""));
    }

    #[test]
    fn lists_the_link_notes_with_reader_text() {
        let root = vault(&[
            ("Links/B.md", "---\ntype: link\n---\n## Archive\n\ntext\n"),
            ("Links/A.md", "---\ntype: link\n---\n## Archive\n\ntext\n"),
            ("Links/Empty.md", "---\ntype: link\n---\n## Archive\n"),
            ("Other.md", "## Archive\n\ntext\n"),
        ]);
        let mut conn = index::open(&root.with_extension("sqlite")).unwrap();
        index::scan(&mut conn, &root, |_| {}).unwrap();
        assert_eq!(reader_notes(&conn).unwrap(), ["Links/A.md", "Links/B.md"]);
    }

    #[test]
    fn the_links_base_answers_pinned_as_a_checkbox() {
        let root = vault(&[
            ("Links/A.md", "---\ntype: link\npinned: true\n---\n"),
            ("Links/B.md", "---\ntype: link\n---\n"),
        ]);
        let mut conn = index::open(&root.with_extension("sqlite")).unwrap();
        index::scan(&mut conn, &root, |_| {}).unwrap();
        let source = include_str!("../../../src/app/features/links/links-base.json");
        let result = crate::bases::query(&conn, source, None, None, None, 0).unwrap();
        let result = serde_json::to_value(result).unwrap();
        let column = result["columns"]
            .as_array()
            .unwrap()
            .iter()
            .position(|c| c["id"] == "pinned")
            .expect("a pinned column");
        let pinned: Vec<(String, serde_json::Value)> = result["rows"]
            .as_array()
            .unwrap()
            .iter()
            .map(|row| {
                let path = row["path"].as_str().unwrap().to_string();
                (path, row["cells"][column].clone())
            })
            .collect();
        let value = |path: &str| pinned.iter().find(|(p, _)| p == path).unwrap().1.clone();
        assert_eq!(value("Links/A.md")["type"], "checkbox");
        assert_eq!(value("Links/A.md")["value"], true);
        assert_ne!(value("Links/B.md")["value"], true);
    }

    #[test]
    fn finds_an_archive_file_next_to_the_note() {
        let root = vault(&[("Links/Sub/.archive/A.png", "png")]);
        let path = archive_path(&root, "Links/Sub/A.md", ".archive/A.png").unwrap();
        assert_eq!(
            path,
            dunce::canonicalize(root.join("Links/Sub/.archive/A.png")).unwrap()
        );
    }

    #[test]
    fn refuses_what_is_no_archive_file_of_the_note() {
        let root = vault(&[
            ("Links/.archive/run.sh", "x"),
            ("Links/.archive/sub/A.html", "x"),
            ("Links/A.html", "x"),
        ]);
        std::fs::write(root.parent().unwrap().join("out.html"), "x").unwrap();
        for file in [
            ".archive/run.sh",
            ".archive/sub/A.html",
            "A.html",
            ".archive/../A.html",
            ".archive/missing.pdf",
            "../out.html",
        ] {
            assert!(archive_path(&root, "Links/A.md", file).is_err(), "{file}");
        }
        std::fs::create_dir_all(root.parent().unwrap().join(".archive")).unwrap();
        std::fs::write(root.parent().unwrap().join(".archive/o.pdf"), "x").unwrap();
        assert!(archive_path(&root, "../A.md", ".archive/o.pdf").is_err());
    }

    #[cfg(unix)]
    #[test]
    fn refuses_a_link_that_leaves_the_vault() {
        let root = vault(&[("Links/.archive/keep.pdf", "x")]);
        let outside = root.parent().unwrap().join("secret.pdf");
        std::fs::write(&outside, "x").unwrap();
        std::os::unix::fs::symlink(&outside, root.join("Links/.archive/A.pdf")).unwrap();
        assert!(archive_path(&root, "Links/A.md", ".archive/A.pdf").is_err());
    }
}
