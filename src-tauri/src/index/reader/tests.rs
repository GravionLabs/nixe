use super::*;
use crate::index::commands::IndexState;
use crate::index::{read, scan, OPENS};
use crate::test_dir::TestDir;

/// A vault with the note `<note>`, scanned into the index `<dir>/<name>.sqlite`.
fn indexed(dir: &Path, name: &str, note: &str) -> PathBuf {
    let root = dir.join(format!("{name}-vault"));
    std::fs::create_dir_all(&root).unwrap();
    std::fs::write(root.join(note), "# A\n\n#tag").unwrap();
    let db = dir.join(format!("{name}.sqlite"));
    scan(&mut open(&db).unwrap(), &root, |_| {}).unwrap();
    db
}

fn opens() -> usize {
    OPENS.with(|n| n.get())
}

fn note_paths(conn: &Connection) -> Result<Vec<String>, String> {
    let notes = read::notes(conn).map_err(|e| e.to_string())?;
    Ok(notes.into_iter().map(|n| n.path).collect())
}

#[test]
fn two_reads_share_one_connection() {
    let dir = TestDir::new("nixe-reader-");
    let db = indexed(&dir, "v", "a.md");
    let reader = Reader::default();
    let before = opens();
    assert_eq!(reader.read_now(&db, note_paths).unwrap(), ["a.md"]);
    assert_eq!(reader.read_now(&db, note_paths).unwrap(), ["a.md"]);
    assert_eq!(opens() - before, 1);
}

#[test]
fn a_read_of_another_index_opens_that_one() {
    let dir = TestDir::new("nixe-reader-");
    let first = indexed(&dir, "first", "a.md");
    let second = indexed(&dir, "second", "b.md");
    let reader = Reader::default();
    reader.read_now(&first, note_paths).unwrap();
    let before = opens();
    assert_eq!(reader.read_now(&second, note_paths).unwrap(), ["b.md"]);
    assert_eq!(opens() - before, 1);
}

#[test]
fn a_failed_read_opens_the_connection_anew() {
    let dir = TestDir::new("nixe-reader-");
    let db = indexed(&dir, "v", "a.md");
    let reader = Reader::default();
    let failed: Result<(), String> = reader.read_now(&db, |conn| {
        conn.execute_batch("SELECT * FROM missing")
            .map_err(|e| e.to_string())
    });
    assert!(failed.unwrap_err().contains("missing"));
    let before = opens();
    assert_eq!(reader.read_now(&db, note_paths).unwrap(), ["a.md"]);
    assert_eq!(opens() - before, 1);
}

#[test]
fn a_read_off_the_calling_thread_leaves_the_connection_for_the_next() {
    let dir = TestDir::new("nixe-reader-");
    let db = indexed(&dir, "v", "a.md");
    let reader = Reader::default();
    let caller = std::thread::current().id();
    let answer = tauri::async_runtime::block_on(reader.read(db.clone(), move |conn| {
        if std::thread::current().id() == caller {
            return Err("read on the calling thread".into());
        }
        note_paths(conn)
    }));
    assert_eq!(answer.unwrap(), ["a.md"]);
    let before = opens();
    assert_eq!(reader.read_now(&db, note_paths).unwrap(), ["a.md"]);
    assert_eq!(opens(), before);
}

#[test]
fn a_read_without_an_indexed_vault_is_an_error() {
    let state = IndexState::default();
    let answer = tauri::async_runtime::block_on(state.read(read::notes));
    assert_eq!(answer.unwrap_err().detail, "no vault is indexed yet");
}
