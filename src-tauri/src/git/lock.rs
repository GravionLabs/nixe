//! One lock per vault root (#1588): every path that writes to the Git repository of a vault
//! (sync, commits, structural operations, Undo, discard and restore, review finish, MCP branch
//! writes and the Git steps of folder triggers; `docs/vault-git.md`) runs under it, so a sync
//! never interleaves with a commit. A second writer waits up to `TIMEOUT` and then gets an error
//! that starts with `VAULT_BUSY` (the command code `vault-busy`) instead of hanging.
//!
//! The lock is reentrant per thread: the writers call each other (`undo_operation` takes a
//! `checkpoint`, `commit_around` a `checkpoint` and a `commit_operation`), and the inner call
//! just counts up. It only serialises the threads of this process; file saves of the editor do
//! not take it.

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Condvar, Mutex, MutexGuard, OnceLock, PoisonError};
use std::thread::{self, ThreadId};
use std::time::{Duration, Instant};

use crate::command_error::{CommandError, ErrorCode};

/// The start of the error of a writer that waited longer than the timeout.
pub const VAULT_BUSY: &str = "vault-busy:";

/// How long a writer waits for the lock. A sync over a slow network can hold it for a while;
/// the commands run on the blocking pool, so the wait never freezes the UI.
pub const TIMEOUT: Duration = Duration::from_secs(30);

#[derive(Debug)]
struct Owner {
    thread: ThreadId,
    depth: usize,
}

#[derive(Default)]
struct Locks {
    owners: Mutex<HashMap<PathBuf, Owner>>,
    freed: Condvar,
}

fn locks() -> &'static Locks {
    static LOCKS: OnceLock<Locks> = OnceLock::new();
    LOCKS.get_or_init(Locks::default)
}

fn owners() -> MutexGuard<'static, HashMap<PathBuf, Owner>> {
    // The map stays consistent when a holder panics: its guard still drops.
    locks()
        .owners
        .lock()
        .unwrap_or_else(PoisonError::into_inner)
}

/// One key per vault, however the root is spelled.
fn key(root: &Path) -> PathBuf {
    dunce::canonicalize(root).unwrap_or_else(|_| root.to_path_buf())
}

/// The error `vault-busy`; a caller that returns a `String` gets its text, which starts with
/// `VAULT_BUSY`.
fn busy() -> CommandError {
    CommandError::coded(
        ErrorCode::VaultBusy,
        format!("{VAULT_BUSY} another Git action of the vault is still running, try again"),
    )
}

/// Runs `f` under the lock of the vault at `root`; waits at most `timeout` for it.
pub fn with_vault_lock<T, E: From<CommandError>>(
    root: &Path,
    timeout: Duration,
    f: impl FnOnce() -> Result<T, E>,
) -> Result<T, E> {
    let _held = acquire(root, timeout)?;
    f()
}

/// `with_vault_lock` with the timeout of the app.
pub fn locked<T, E: From<CommandError>>(
    root: &Path,
    f: impl FnOnce() -> Result<T, E>,
) -> Result<T, E> {
    with_vault_lock(root, timeout(), f)
}

/// Releases one level of the lock when dropped, also on a panic.
struct Held {
    key: PathBuf,
}

impl Drop for Held {
    fn drop(&mut self) {
        let mut owners = owners();
        let Some(owner) = owners.get_mut(&self.key) else {
            return;
        };
        owner.depth -= 1;
        if owner.depth == 0 {
            owners.remove(&self.key);
            drop(owners);
            #[cfg(test)]
            probe::record(&self.key, "out");
            locks().freed.notify_all();
        }
    }
}

fn acquire(root: &Path, timeout: Duration) -> Result<Held, CommandError> {
    let key = key(root);
    let me = thread::current().id();
    let deadline = Instant::now().checked_add(timeout);
    let mut owners = owners();
    loop {
        match owners.get_mut(&key) {
            None => {
                owners.insert(
                    key.clone(),
                    Owner {
                        thread: me,
                        depth: 1,
                    },
                );
                drop(owners);
                #[cfg(test)]
                probe::entered(&key);
                return Ok(Held { key });
            }
            Some(owner) if owner.thread == me => {
                owner.depth += 1;
                return Ok(Held { key });
            }
            Some(_) => {
                let wait = match deadline {
                    Some(deadline) => deadline.saturating_duration_since(Instant::now()),
                    None => Duration::MAX,
                };
                if wait.is_zero() {
                    return Err(busy());
                }
                owners = locks()
                    .freed
                    .wait_timeout(owners, wait)
                    .unwrap_or_else(PoisonError::into_inner)
                    .0;
            }
        }
    }
}

#[cfg(not(test))]
fn timeout() -> Duration {
    TIMEOUT
}

#[cfg(test)]
fn timeout() -> Duration {
    probe::TIMEOUT.with(|t| t.get()).unwrap_or(TIMEOUT)
}

/// What the tests see of the lock: a shorter timeout for the calling thread, and for a watched
/// vault a log of who took and released the lock, with a pause after each take so that two
/// writers would overlap without the lock.
#[cfg(test)]
pub(crate) mod probe {
    use super::*;
    use std::cell::Cell;

    thread_local! {
        pub(super) static TIMEOUT: Cell<Option<Duration>> = const { Cell::new(None) };
    }

    struct Watch {
        hold: Duration,
        log: Vec<String>,
    }

    fn watches() -> MutexGuard<'static, HashMap<PathBuf, Watch>> {
        static WATCHES: OnceLock<Mutex<HashMap<PathBuf, Watch>>> = OnceLock::new();
        WATCHES
            .get_or_init(Mutex::default)
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
    }

    /// Runs `f` with `timeout` as the wait of every writer it calls on this thread.
    pub(crate) fn with_timeout<T>(timeout: Duration, f: impl FnOnce() -> T) -> T {
        let before = TIMEOUT.with(|t| t.replace(Some(timeout)));
        let out = f();
        TIMEOUT.with(|t| t.set(before));
        out
    }

    /// Logs the takes of the lock of `root`; each one keeps it at least `hold` longer.
    pub(crate) fn watch(root: &Path, hold: Duration) {
        watches().insert(
            key(root),
            Watch {
                hold,
                log: Vec::new(),
            },
        );
    }

    /// `in <thread name>` and `out <thread name>` in the order they happened.
    pub(crate) fn log(root: &Path) -> Vec<String> {
        watches()
            .get(&key(root))
            .map(|w| w.log.clone())
            .unwrap_or_default()
    }

    pub(super) fn record(key: &Path, what: &str) {
        if let Some(w) = watches().get_mut(key) {
            let name = thread::current().name().unwrap_or("?").to_owned();
            w.log.push(format!("{what} {name}"));
        }
    }

    /// Holds the lock of a vault on another thread until it is dropped.
    pub(crate) struct Holder {
        release: Option<std::sync::mpsc::Sender<()>>,
        thread: Option<thread::JoinHandle<()>>,
    }

    impl Drop for Holder {
        fn drop(&mut self) {
            drop(self.release.take());
            if let Some(thread) = self.thread.take() {
                let _ = thread.join();
            }
        }
    }

    /// Takes the lock of `root` on another thread and returns once it is held.
    pub(crate) fn hold(root: &Path) -> Holder {
        let (taken_tx, taken_rx) = std::sync::mpsc::channel();
        let (release_tx, release_rx) = std::sync::mpsc::channel::<()>();
        let root = root.to_path_buf();
        let thread = thread::spawn(move || {
            let _ = with_vault_lock(&root, super::TIMEOUT, || {
                let _ = taken_tx.send(());
                let _ = release_rx.recv();
                Ok::<_, CommandError>(())
            });
        });
        taken_rx.recv().unwrap();
        Holder {
            release: Some(release_tx),
            thread: Some(thread),
        }
    }

    pub(super) fn entered(key: &Path) {
        record(key, "in");
        let hold = watches().get(key).map(|w| w.hold);
        if let Some(hold) = hold {
            thread::sleep(hold);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::probe::hold;
    use super::*;
    use crate::test_dir::TestDir;

    fn vault(name: &str) -> TestDir {
        TestDir::new(&format!("nixe-lock-{name}-"))
    }

    #[test]
    fn a_nested_take_on_the_same_thread_does_not_wait() {
        let dir = vault("nested");
        let out = with_vault_lock(&dir, Duration::from_millis(10), || {
            with_vault_lock(&dir, Duration::from_millis(10), || Ok::<_, CommandError>(7))
        });
        assert_eq!(out, Ok(7));
    }

    #[test]
    fn a_second_writer_gets_the_busy_error_after_the_timeout() {
        let dir = vault("busy");
        let holder = hold(&dir);
        let started = Instant::now();
        let err = with_vault_lock(
            &dir,
            Duration::from_millis(50),
            || Ok::<_, CommandError>(()),
        )
        .unwrap_err();
        assert_eq!(err.code, ErrorCode::VaultBusy);
        assert!(err.detail.starts_with("vault-busy:"), "{err}");
        assert!(started.elapsed() >= Duration::from_millis(50));
        drop(holder);
    }

    #[test]
    fn a_waiting_writer_runs_once_the_lock_is_released() {
        let dir = vault("wait");
        let holder = hold(&dir);
        let root = dir.to_path_buf();
        let waiter =
            thread::spawn(move || with_vault_lock(&root, TIMEOUT, || Ok::<_, CommandError>("ran")));
        thread::sleep(Duration::from_millis(50));
        assert!(!waiter.is_finished());
        drop(holder);
        assert_eq!(waiter.join().unwrap(), Ok("ran"));
    }

    #[test]
    fn the_lock_is_free_again_after_an_error_and_after_a_panic() {
        let dir = vault("release");
        let err: Result<(), String> = with_vault_lock(&dir, TIMEOUT, || Err("boom".into()));
        assert_eq!(err, Err("boom".to_string()));
        let root = dir.to_path_buf();
        let panicked = thread::spawn(move || {
            let _: Result<(), String> = with_vault_lock(&root, TIMEOUT, || panic!("in the lock"));
        })
        .join();
        assert!(panicked.is_err());
        assert_eq!(
            with_vault_lock(&dir, Duration::from_millis(10), || Ok::<_, CommandError>(1)),
            Ok(1)
        );
    }

    #[test]
    fn other_vaults_and_other_spellings_of_the_root() {
        let a = vault("a");
        let b = vault("b");
        let holder = hold(&a);
        // Another vault is not blocked.
        assert_eq!(
            with_vault_lock(&b, Duration::from_millis(10), || Ok::<_, CommandError>(())),
            Ok(())
        );
        // The same vault through `..` is.
        let other_spelling = a.join("..").join(a.file_name().unwrap());
        let err = with_vault_lock(&other_spelling, Duration::from_millis(10), || {
            Ok::<_, CommandError>(())
        });
        assert_eq!(err.unwrap_err().code, ErrorCode::VaultBusy);
        drop(holder);
    }

    #[test]
    fn locked_uses_the_timeout_of_the_probe() {
        let dir = vault("probe-timeout");
        let holder = hold(&dir);
        let err = probe::with_timeout(Duration::from_millis(10), || {
            locked(&dir, || Ok::<_, CommandError>(()))
        });
        assert_eq!(err.unwrap_err().code, ErrorCode::VaultBusy);
        drop(holder);
    }
}
