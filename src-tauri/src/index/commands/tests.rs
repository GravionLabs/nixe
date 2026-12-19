use super::*;
use crate::index::OPENS;
use crate::test_dir::TestDir;

/// A vault with one note `a.md`, scanned into the index `<dir>/<name>.sqlite`.
fn indexed(dir: &Path, name: &str) -> PathBuf {
    let root = dir.join(format!("{name}-vault"));
    std::fs::create_dir_all(&root).unwrap();
    std::fs::write(root.join("a.md"), "# A\n\n#tag").unwrap();
    let db = dir.join(format!("{name}.sqlite"));
    scan(&mut open(&db).unwrap(), &root, |_| {}).unwrap();
    db
}

fn state_on(db: &Path) -> IndexState {
    let state = IndexState::default();
    *state.db.lock().unwrap() = Some(db.to_path_buf());
    state
}

fn opens() -> usize {
    OPENS.with(|n| n.get())
}

fn note_paths(conn: &rusqlite::Connection) -> Result<Vec<String>, String> {
    let notes = read::notes(conn).map_err(|e| e.to_string())?;
    Ok(notes.into_iter().map(|n| n.path).collect())
}

#[test]
fn two_reads_share_one_connection() {
    let dir = TestDir::new("nixe-reader-");
    let state = state_on(&indexed(&dir, "v"));
    let before = opens();
    assert_eq!(state.read_now(note_paths).unwrap(), ["a.md"]);
    assert_eq!(state.read_now(note_paths).unwrap(), ["a.md"]);
    assert_eq!(opens() - before, 1);
}

#[test]
fn a_read_of_another_index_opens_that_one() {
    let dir = TestDir::new("nixe-reader-");
    let state = state_on(&indexed(&dir, "first"));
    state.read_now(note_paths).unwrap();
    let second = dir.join("second-vault");
    std::fs::create_dir_all(&second).unwrap();
    std::fs::write(second.join("b.md"), "B").unwrap();
    let db = dir.join("second.sqlite");
    scan(&mut open(&db).unwrap(), &second, |_| {}).unwrap();
    *state.db.lock().unwrap() = Some(db);
    let before = opens();
    assert_eq!(state.read_now(note_paths).unwrap(), ["b.md"]);
    assert_eq!(opens() - before, 1);
}

#[test]
fn a_failed_read_opens_the_connection_anew() {
    let dir = TestDir::new("nixe-reader-");
    let state = state_on(&indexed(&dir, "v"));
    let failed: Result<(), String> = state.read_now(|conn| {
        conn.execute_batch("SELECT * FROM missing")
            .map_err(|e| e.to_string())
    });
    assert!(failed.unwrap_err().contains("missing"));
    let before = opens();
    assert_eq!(state.read_now(note_paths).unwrap(), ["a.md"]);
    assert_eq!(opens() - before, 1);
}

#[test]
fn a_read_without_an_indexed_vault_is_an_error() {
    let state = IndexState::default();
    let answer = state.read_now(note_paths);
    assert_eq!(answer.unwrap_err(), "no vault is indexed yet");
    let answer = tauri::async_runtime::block_on(state.read(note_paths));
    assert_eq!(answer.unwrap_err().detail, "no vault is indexed yet");
}

#[test]
fn a_read_off_the_calling_thread_answers_from_the_shared_connection() {
    let dir = TestDir::new("nixe-reader-");
    let state = state_on(&indexed(&dir, "v"));
    let caller = std::thread::current().id();
    let answer = tauri::async_runtime::block_on(state.read(move |conn| {
        assert_ne!(std::thread::current().id(), caller);
        note_paths(conn)
    }));
    assert_eq!(answer.unwrap(), ["a.md"]);
    assert!(state.reader.lock().unwrap().is_some());
}
