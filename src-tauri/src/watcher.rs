//! A debounced file watcher that reports changes only. On Linux, `notify` also reports every
//! open of a file or folder; passing that on makes a watcher react to its own reads forever.
//! When events are lost (an overflowed queue, an error of the watcher) the batch says so.

use std::collections::BTreeSet;
use std::path::PathBuf;
use std::sync::mpsc::{self, Receiver, RecvTimeoutError, Sender};
use std::time::{Duration, Instant};

use notify::event::{AccessKind, AccessMode};
use notify::{Event, EventKind, RecommendedWatcher, RecursiveMode, Watcher};

/// A batch is delivered at the latest after this many delays, also while changes keep coming.
const MAX_DELAYS: u32 = 4;
/// A batch with lost events waits longer for the burst to end: its caller reads the whole folder
/// again, which should happen once and not every few delays.
const MAX_RESCAN_DELAYS: u32 = 40;

/// What happened during one burst.
#[derive(Debug, Default, PartialEq, Eq)]
pub struct Batch {
    /// The changed paths, sorted and without duplicates.
    pub paths: Vec<PathBuf>,
    /// Events were lost: `paths` is not everything that changed, so read the folders again.
    pub rescan: bool,
}

/// A running watch; dropping it stops the watching and its thread.
pub struct Watch(
    #[expect(
        dead_code,
        reason = "held so that dropping the watch stops the watching"
    )]
    RecommendedWatcher,
);

fn is_change(kind: &EventKind) -> bool {
    match kind {
        EventKind::Access(access) => *access == AccessKind::Close(AccessMode::Write),
        _ => true,
    }
}

fn changed_paths(event: Event) -> Vec<PathBuf> {
    if !is_change(&event.kind) {
        return Vec::new();
    }
    // Windows reports a folder as modified when what it holds changed, also later, once it is
    // read. The entries are reported themselves.
    #[cfg(windows)]
    if matches!(
        event.kind,
        EventKind::Modify(notify::event::ModifyKind::Any)
    ) {
        return event.paths.into_iter().filter(|p| !p.is_dir()).collect();
    }
    event.paths
}

/// What one event of `notify` adds to the batch; `None` when it reports no change.
fn received(event: notify::Result<Event>) -> Option<Batch> {
    let (paths, rescan) = match event {
        Ok(event) => {
            let rescan = event.need_rescan();
            (changed_paths(event), rescan)
        }
        Err(e) => {
            log::warn!("file watcher: {e}");
            (Vec::new(), true)
        }
    };
    (rescan || !paths.is_empty()).then_some(Batch { paths, rescan })
}

fn handler(tx: Sender<Batch>) -> impl FnMut(notify::Result<Event>) + Send + 'static {
    move |event| {
        if let Some(batch) = received(event) {
            let _ = tx.send(batch);
        }
    }
}

/// Collects what `rx` receives into one batch per burst until the sender is gone.
fn deliver(rx: &Receiver<Batch>, delay: Duration, mut on_batch: impl FnMut(Batch)) {
    while let Ok(first) = rx.recv() {
        let start = Instant::now();
        let mut rescan = first.rescan;
        let mut paths: BTreeSet<PathBuf> = first.paths.into_iter().collect();
        loop {
            let delays = if rescan {
                MAX_RESCAN_DELAYS
            } else {
                MAX_DELAYS
            };
            let left = (start + delay * delays).saturating_duration_since(Instant::now());
            if left.is_zero() {
                break;
            }
            match rx.recv_timeout(delay.min(left)) {
                Ok(next) => {
                    rescan |= next.rescan;
                    paths.extend(next.paths);
                }
                Err(RecvTimeoutError::Timeout) => break,
                // The watch was dropped.
                Err(RecvTimeoutError::Disconnected) => return,
            }
        }
        on_batch(Batch {
            paths: paths.into_iter().collect(),
            rescan,
        });
    }
}

/// Watches `paths` and calls `on_batch` with what changed once no further change arrived
/// for `delay`. With several paths, one that cannot be watched is skipped.
pub fn watch(
    paths: &[PathBuf],
    mode: RecursiveMode,
    delay: Duration,
    on_batch: impl FnMut(Batch) + Send + 'static,
) -> notify::Result<Watch> {
    let (tx, rx) = mpsc::channel();
    let mut watcher = notify::recommended_watcher(handler(tx))?;
    let mut failed = None;
    let mut watching = false;
    for path in paths {
        match watcher.watch(path, mode) {
            Ok(()) => watching = true,
            Err(e) => failed = Some(e),
        }
    }
    if let (false, Some(e)) = (watching, failed) {
        return Err(e);
    }
    std::thread::Builder::new()
        .name("file-watch".into())
        .spawn(move || deliver(&rx, delay, on_batch))?;
    Ok(Watch(watcher))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_dir::TestDir;
    use std::fs;
    use std::path::Path;
    use std::sync::{Arc, Mutex};

    const DELAY: Duration = Duration::from_millis(100);

    type Batches = Arc<Mutex<Vec<Vec<PathBuf>>>>;

    fn dir(name: &str) -> TestDir {
        let dir = TestDir::new(&format!("nixe-watcher-{name}-"));
        fs::create_dir_all(dir.join("sub")).unwrap();
        fs::write(dir.join("sub/a.md"), "a").unwrap();
        dir
    }

    fn start(dir: &Path) -> (Watch, Batches) {
        let batches = Batches::default();
        let sink = batches.clone();
        let watch = watch(
            &[dir.to_path_buf()],
            RecursiveMode::Recursive,
            DELAY,
            move |batch| sink.lock().unwrap().push(batch.paths),
        )
        .unwrap();
        (watch, batches)
    }

    fn settle() {
        std::thread::sleep(DELAY * 8);
    }

    #[test]
    fn reading_a_folder_and_its_files_is_not_reported() {
        let dir = dir("read");
        let (_watch, batches) = start(&dir);
        // macOS also reports what was written just before the watch started (FSEvents).
        settle();
        batches.lock().unwrap().clear();
        for entry in fs::read_dir(dir.join("sub")).unwrap() {
            fs::read(entry.unwrap().path()).unwrap();
        }
        fs::read_dir(&dir).unwrap().for_each(drop);
        settle();
        assert_eq!(*batches.lock().unwrap(), Vec::<Vec<PathBuf>>::new());
    }

    #[test]
    fn a_new_file_is_reported_even_when_the_handler_reads_the_folder() {
        let dir = dir("create");
        let batches = Batches::default();
        let (sink, root) = (batches.clone(), dir.to_path_buf());
        let _watch = watch(
            &[dir.to_path_buf()],
            RecursiveMode::Recursive,
            DELAY,
            move |batch| {
                fs::read_dir(root.join("sub")).unwrap().for_each(drop);
                fs::read(root.join("sub/a.md")).unwrap();
                sink.lock().unwrap().push(batch.paths);
            },
        )
        .unwrap();
        fs::write(dir.join("sub/new.md"), "x").unwrap();
        settle();
        let seen = batches.lock().unwrap().clone();
        assert_eq!(seen.len(), 1, "{seen:?}");
        assert!(seen[0].contains(&dir.join("sub/new.md")));
    }

    #[test]
    fn a_missing_path_among_others_is_skipped() {
        let dir = dir("missing");
        let paths = [dir.join("gone"), dir.to_path_buf()];
        assert!(watch(&paths, RecursiveMode::Recursive, DELAY, |_| {}).is_ok());
        assert!(watch(&paths[..1], RecursiveMode::Recursive, DELAY, |_| {}).is_err());
    }

    #[test]
    fn a_burst_is_debounced_to_few_batches() {
        let dir = dir("burst");
        let (_watch, batches) = start(&dir);
        for i in 0..40 {
            fs::write(dir.join(format!("sub/{i}.md")), "x").unwrap();
            fs::write(dir.join(format!("sub/{i}.md")), "xy").unwrap();
        }
        settle();
        let seen = batches.lock().unwrap().clone();
        assert!(!seen.is_empty(), "the burst is reported");
        assert!(seen.len() <= 4, "{} batches for 80 writes", seen.len());
    }

    /// Feeds `events` to the handler of the watcher in one burst and returns the batches.
    fn batches_of(events: Vec<notify::Result<Event>>) -> Vec<Batch> {
        let (tx, rx) = mpsc::channel();
        let mut handle = handler(tx);
        events.into_iter().for_each(&mut handle);
        let (sink, batches) = mpsc::channel();
        let delivery = std::thread::spawn(move || {
            deliver(&rx, DELAY, |batch| sink.send(batch).unwrap());
        });
        std::thread::sleep(DELAY * 8);
        // Ends the delivery thread.
        drop(handle);
        delivery.join().unwrap();
        batches.iter().collect()
    }

    fn overflow() -> notify::Result<Event> {
        Ok(Event::new(EventKind::Other).set_flag(notify::event::Flag::Rescan))
    }

    fn failure() -> notify::Result<Event> {
        Err(notify::Error::generic("lost"))
    }

    #[test]
    fn an_event_with_the_rescan_flag_asks_for_a_rescan() {
        let batches = batches_of(vec![overflow()]);
        assert_eq!(batches.len(), 1);
        assert!(batches[0].rescan);
    }

    #[test]
    fn an_error_of_the_watcher_asks_for_a_rescan() {
        let batches = batches_of(vec![failure()]);
        assert_eq!(batches.len(), 1);
        assert!(batches[0].rescan);
    }

    #[test]
    fn a_burst_of_lost_events_asks_for_one_rescan() {
        let created = Event::new(EventKind::Create(notify::event::CreateKind::File))
            .add_path("/v/a.md".into());
        let batches = batches_of(vec![overflow(), failure(), Ok(created), overflow()]);
        assert_eq!(
            batches,
            [Batch {
                paths: vec!["/v/a.md".into()],
                rescan: true
            }]
        );
    }

    #[test]
    fn an_ordinary_change_asks_for_no_rescan() {
        let created = Event::new(EventKind::Create(notify::event::CreateKind::File))
            .add_path("/v/a.md".into());
        assert!(!batches_of(vec![Ok(created)])[0].rescan);
    }
}
