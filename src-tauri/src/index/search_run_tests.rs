use std::path::PathBuf;
use std::sync::atomic::AtomicUsize;
use std::sync::mpsc;
use std::sync::Mutex;

use super::*;
use crate::index::commands::{search_workspace_in, RootArg};
use crate::index::mind_map::{build_until, Start};
use crate::index::search::{matching_notes_until, search_roots_until, SearchRoot};
use crate::index::{index_path, open, read, scan};
use crate::test_dir::TestDir;

/// A vault of the notes `a.md`, `b.md` and `c.md` with the word `tea`, and its index.
fn indexed(dir: &TestDir) -> PathBuf {
    let root = dir.join("vault");
    std::fs::create_dir_all(&root).unwrap();
    for name in ["a.md", "b.md", "c.md"] {
        std::fs::write(root.join(name), "green tea #drink").unwrap();
    }
    let db = dir.join("index.sqlite");
    scan(&mut open(&db).unwrap(), &root, |_| {}).unwrap();
    db
}

/// A clock that tells the number of each of its reads, and holds the read `held` until `release`.
struct HeldClock {
    reads: Arc<AtomicUsize>,
    inside: mpsc::Receiver<()>,
    release: mpsc::Sender<()>,
}

fn held_clock(held: usize) -> (impl Fn() -> Instant + Send, HeldClock) {
    let (entered, inside) = mpsc::channel();
    let (release, released) = mpsc::channel::<()>();
    let released = Mutex::new(released);
    let reads = Arc::new(AtomicUsize::new(0));
    let count = reads.clone();
    let start = Instant::now();
    let clock = move || {
        if count.fetch_add(1, Ordering::SeqCst) + 1 == held {
            entered.send(()).unwrap();
            released.lock().unwrap().recv().unwrap();
        }
        start
    };
    let handle = HeldClock {
        reads,
        inside,
        release,
    };
    (clock, handle)
}

/// A clock that reads `after` later from its second read on.
fn jumping_clock(after: Duration) -> impl Fn() -> Instant + Send {
    let start = Instant::now();
    let reads = AtomicUsize::new(0);
    move || match reads.fetch_add(1, Ordering::SeqCst) {
        0 => start,
        _ => start + after,
    }
}

#[test]
fn a_newer_ticket_stops_the_older_search_only() {
    let searches = Searches::default();
    let older = searches.next();
    assert!(older.check().is_ok());
    let newer = searches.next();
    assert!(matches!(older.check(), Err(SearchError::Stopped)));
    assert!(newer.check().is_ok());
}

#[test]
fn a_passed_deadline_stops_the_search() {
    let just_before = Stop::limited_by(jumping_clock(LIMIT - Duration::from_millis(1)));
    assert!(just_before.check().is_ok());
    let at_the_limit = Stop::limited_by(jumping_clock(LIMIT));
    assert!(matches!(at_the_limit.check(), Err(SearchError::TooLong)));
    assert!(Stop::never().check().is_ok());
}

#[test]
fn each_end_of_a_search_has_its_code() {
    let code = |e: SearchError| CommandError::from(e).code;
    assert_eq!(code(SearchError::Stopped), ErrorCode::Cancelled);
    assert_eq!(code(SearchError::TooLong), ErrorCode::SearchTooLong);
    let invalid = CommandError::from(SearchError::Invalid("unclosed group".into()));
    assert_eq!(invalid.code, ErrorCode::InvalidSearch);
    assert_eq!(invalid.params["reason"], "unclosed group");
    let broken = SearchError::from(rusqlite::Error::InvalidQuery);
    assert_eq!(code(broken), ErrorCode::Unknown);
    assert_eq!(
        String::from(SearchError::TooLong),
        "the search took longer than 10 seconds"
    );
}

#[test]
fn the_graph_filter_a_mind_map_and_mcp_end_at_the_limit() {
    let dir = TestDir::new("nixe-search-run-");
    let conn = open(&indexed(&dir)).unwrap();
    let roots = [SearchRoot {
        name: "Notes",
        path: "/notes",
        conn: &conn,
    }];
    let late = || Stop::limited_by(jumping_clock(LIMIT));

    let graph = matching_notes_until(&roots, "tea", &late());
    assert!(matches!(graph, Err(SearchError::TooLong)));
    let mcp = search_roots_until(&roots, "tea", &late());
    assert!(matches!(mcp, Err(SearchError::TooLong)));
    let map = build_until(&roots, &Start::Query("tea".into()), 1, &late());
    assert_eq!(map.unwrap_err().code, ErrorCode::SearchTooLong);
}

#[test]
fn a_newer_search_ends_the_running_one_before_its_next_note_and_tags_do_not_wait() {
    let dir = TestDir::new("nixe-search-run-");
    let db = indexed(&dir);
    let state = IndexState::default();
    *state.db.lock().unwrap() = Some(db.clone());
    // Read 1 sets the deadline, 2 is the check of the term, 3 of the first note.
    let (clock, held) = held_clock(3);
    let older = state.searches.next_by(clock);

    std::thread::scope(|threads| {
        let (searches, index) = (&state.searches, &db);
        let older = threads.spawn(move || searches.notes(index, "tea", &older));
        held.inside.recv_timeout(LIMIT).unwrap();

        let tags = tauri::async_runtime::block_on(state.read(read::tags)).unwrap();
        assert_eq!(tags.len(), 1);

        let stop = state.searches.next();
        let newer = threads.spawn(move || searches.notes(index, "tea", &stop));
        held.release.send(()).unwrap();

        assert!(matches!(older.join().unwrap(), Err(SearchError::Stopped)));
        assert_eq!(newer.join().unwrap().unwrap().len(), 3);
    });
    assert_eq!(held.reads.load(Ordering::SeqCst), 3, "no later note");
}

#[test]
fn a_newer_search_ends_a_workspace_search_before_its_next_note() {
    let dir = TestDir::new("nixe-search-run-");
    indexed(&dir);
    let vault = dir.join("vault");
    let data_dir = dir.join("data");
    let index = index_path(&data_dir, &vault);
    scan(&mut open(&index).unwrap(), &vault, |_| {}).unwrap();
    let roots = [RootArg {
        path: vault.to_string_lossy().into_owned(),
        name: "Notes".into(),
    }];
    let searches = Searches::default();
    // Read 1 sets the deadline, 2 is the check of the term, 3 of the first note.
    let (clock, held) = held_clock(3);
    let older = searches.next_by(clock);

    std::thread::scope(|threads| {
        let (data_dir, roots) = (&data_dir, &roots);
        let older = threads.spawn(move || search_workspace_in(data_dir, roots, "tea", &older));
        held.inside.recv_timeout(LIMIT).unwrap();

        let _newer = searches.next();
        held.release.send(()).unwrap();

        assert!(matches!(older.join().unwrap(), Err(SearchError::Stopped)));
    });
    assert_eq!(held.reads.load(Ordering::SeqCst), 3, "no later note");
}

/// The text of the function `name` in `source`, up to the brace that closes it.
fn function<'a>(source: &'a str, name: &str) -> &'a str {
    let at = source.find(&format!("fn {name}(")).expect(name);
    let line = &source[source[..at].rfind('\n').map_or(0, |i| i + 1)..];
    let indent = &line[..line.len() - line.trim_start().len()];
    let end = source[at..].find(&format!("\n{indent}}}")).expect(name);
    &source[at..at + end]
}

/// The commands need an `AppHandle` and the MCP tool takes no clock, so their sources show the
/// `Stop` they give the search: a newer search and the limit for what the user types, the limit
/// for the others.
#[test]
fn every_search_of_the_app_and_of_mcp_takes_its_stop() {
    let commands = include_str!("commands.rs");
    let mcp = include_str!("../mcp.rs");
    for (source, name, stop) in [
        (commands, "search_notes", "state.searches.next()"),
        (commands, "search_workspace", "state.searches.next()"),
        (commands, "graph_matches", "Stop::limited()"),
        (commands, "mind_map", "Stop::limited()"),
        (mcp, "search", "Stop::limited()"),
    ] {
        assert!(function(source, name).contains(stop), "{name}: no {stop}");
    }
}

#[test]
fn a_search_that_ran_too_long_leaves_the_connection_for_the_next() {
    let dir = TestDir::new("nixe-search-run-");
    let db = indexed(&dir);
    let state = IndexState::default();
    *state.db.lock().unwrap() = Some(db);
    let late = state.searches.next_by(jumping_clock(LIMIT));

    let answer = tauri::async_runtime::block_on(state.search("tea".into(), late));
    assert_eq!(answer.unwrap_err().code, ErrorCode::SearchTooLong);

    let opens = crate::index::OPENS.with(std::cell::Cell::get);
    let next = state.searches.next();
    assert_eq!(
        state
            .searches
            .notes(&dir.join("index.sqlite"), "tea", &next)
            .unwrap()
            .len(),
        3
    );
    // The blocking pool opened it; this thread did not have to.
    assert_eq!(crate::index::OPENS.with(std::cell::Cell::get), opens);
}
