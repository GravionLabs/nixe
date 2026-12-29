//! The PTY sessions: opening, input, closing and reaping.
//! On Windows the output of a ConPTY does not end with the child but with the console host, which
//! runs until the pseudoconsole is closed; `portable-pty` closes it when the master is dropped. A
//! session there has a third thread that waits for the child and drops the master (#1759).

use super::Shell;
use std::collections::HashMap;
use std::io::{Read, Write};
use std::path::Path;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::mpsc::Sender;
use std::sync::{Arc, Mutex};
use std::thread::JoinHandle;
use std::time::{Duration, Instant};

use portable_pty::{native_pty_system, Child, CommandBuilder, MasterPty, PtySize};

/// How long closing waits for the reader thread to end.
const JOIN_TIMEOUT: Duration = Duration::from_secs(2);

/// How often the console thread of Windows looks whether the child has exited.
const EXIT_POLL: Duration = Duration::from_millis(50);

/// What a session reports to its sink.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Event {
    Output(Vec<u8>),
    /// The output ended: the child exited or the session was closed.
    Exit,
}

type Sink = Arc<dyn Fn(Event) + Send + Sync>;

struct Session {
    /// None once the console thread took it, on Windows after the child exited.
    master: Option<Box<dyn MasterPty + Send>>,
    /// To the writer thread, which ends when this is dropped.
    input: Sender<Vec<u8>>,
    child: Box<dyn Child + Send + Sync>,
    reader: Option<JoinHandle<()>>,
    reader_done: Arc<AtomicBool>,
    /// The reader thread waits for this before it emits; `attach` sends it. Dropped on close.
    go: Option<Sender<()>>,
}

/// The open sessions by id.
#[derive(Default)]
pub struct Sessions {
    next: AtomicU64,
    map: Arc<Mutex<HashMap<u64, Session>>>,
}

impl Sessions {
    /// Starts `shell` in `cwd` and returns the session id.
    pub fn open(
        &self,
        shell: &Shell,
        cwd: &Path,
        rows: u16,
        cols: u16,
        sink: impl Fn(u64, Event) + Send + Sync + 'static,
    ) -> Result<u64, String> {
        let pair = native_pty_system()
            .openpty(size(rows, cols))
            .map_err(|e| format!("terminal: {e}"))?;
        let mut cmd = CommandBuilder::new(&shell.program);
        cmd.args(&shell.args);
        cmd.cwd(cwd);
        cmd.env("TERM", "xterm-256color");
        if let Some(path) = &shell.path {
            cmd.env("PATH", path);
        }
        for (key, value) in &shell.env {
            cmd.env(key, value);
        }
        let child = pair
            .slave
            .spawn_command(cmd)
            .map_err(|e| format!("terminal: {}: {e}", shell.program))?;
        // The slave end must close here, else the reader never sees the end of the output.
        drop(pair.slave);
        let mut reader = pair
            .master
            .try_clone_reader()
            .map_err(|e| format!("terminal: {e}"))?;
        let mut writer = pair
            .master
            .take_writer()
            .map_err(|e| format!("terminal: {e}"))?;

        let id = self.next.fetch_add(1, Ordering::Relaxed) + 1;
        let sink: Sink = Arc::new(move |event| sink(id, event));
        let done = Arc::new(AtomicBool::new(false));
        let thread_done = done.clone();
        let (go, wait) = std::sync::mpsc::channel::<()>();
        // A write blocks while the child does not read: it has a thread of its own, so that neither
        // the caller (the main thread) nor the lock of the sessions waits for it.
        let (input, pending) = std::sync::mpsc::channel::<Vec<u8>>();
        std::thread::Builder::new()
            .name(format!("terminal-{id}-input"))
            .spawn(move || {
                for data in pending {
                    if let Err(e) = writer.write_all(&data).and_then(|_| writer.flush()) {
                        log::warn!("terminal {id}: input not written: {e}");
                        break;
                    }
                }
            })
            .map_err(|e| format!("terminal: {e}"))?;
        let sessions = self.map.clone();
        let handle = std::thread::Builder::new()
            .name(format!("terminal-{id}"))
            .spawn(move || {
                // The frontend listens only once it has the id; output before that would be lost.
                // A closed session drops the sender, which ends the wait too.
                let _ = wait.recv();
                let mut buf = [0u8; 8192];
                while let Ok(n) = reader.read(&mut buf) {
                    if n == 0 {
                        break;
                    }
                    sink(Event::Output(buf[..n].to_vec()));
                }
                thread_done.store(true, Ordering::SeqCst);
                // The child ended by itself: reap it here. After `close` there is nothing to remove.
                let ended = sessions.lock().unwrap().remove(&id);
                if let Some(mut session) = ended {
                    session.reader = None; // this thread: it cannot wait for itself
                    finish(session);
                }
                sink(Event::Exit);
            })
            .map_err(|e| format!("terminal: {e}"))?;
        self.map.lock().unwrap().insert(
            id,
            Session {
                master: Some(pair.master),
                input,
                child,
                reader: Some(handle),
                reader_done: done,
                go: Some(go),
            },
        );
        // After the insert: the thread ends when it does not find the session.
        if cfg!(windows) {
            let sessions = self.map.clone();
            let spawned = std::thread::Builder::new()
                .name(format!("terminal-{id}-console"))
                .spawn(move || close_console_after_child(&sessions, id));
            if let Err(e) = spawned {
                let _ = self.close(id);
                return Err(format!("terminal: {e}"));
            }
        }
        Ok(id)
    }

    /// The frontend listens now: the output of the session starts to flow.
    pub fn attach(&self, id: u64) -> Result<(), String> {
        let mut map = self.map.lock().unwrap();
        let session = map.get_mut(&id).ok_or_else(|| not_open(id))?;
        if let Some(go) = session.go.take() {
            let _ = go.send(());
        }
        Ok(())
    }

    /// Queues `data` for the shell; it does not wait until the child reads it.
    pub fn write(&self, id: u64, data: &[u8]) -> Result<(), String> {
        let map = self.map.lock().unwrap();
        let session = map.get(&id).ok_or_else(|| not_open(id))?;
        session
            .input
            .send(data.to_vec())
            .map_err(|_| "terminal: the input is closed".to_string())
    }

    pub fn resize(&self, id: u64, rows: u16, cols: u16) -> Result<(), String> {
        let map = self.map.lock().unwrap();
        let session = map.get(&id).ok_or_else(|| not_open(id))?;
        match &session.master {
            Some(master) => master
                .resize(size(rows, cols))
                .map_err(|e| format!("terminal: {e}")),
            // The child has exited: there is no console left to resize.
            None => Ok(()),
        }
    }

    /// Kills the child, reaps it and frees the session; an error when it is not open.
    pub fn close(&self, id: u64) -> Result<(), String> {
        let session = self
            .map
            .lock()
            .unwrap()
            .remove(&id)
            .ok_or_else(|| not_open(id))?;
        finish(session);
        Ok(())
    }

    /// Closes every session (app exit).
    pub fn close_all(&self) {
        let sessions: Vec<Session> = self.map.lock().unwrap().drain().map(|(_, s)| s).collect();
        sessions.into_iter().for_each(finish);
    }

    #[cfg(test)]
    pub(super) fn len(&self) -> usize {
        self.map.lock().unwrap().len()
    }
}

/// Waits for the child of session `id` and then drops the master, which closes the console; the
/// reader thread goes on reading, sees the end of the output and reaps the session. Before Windows
/// 11 24H2 closing waits until the output is drained: so neither on the reader thread nor under the
/// lock, and before `attach` it waits for the reader to start. Ends early when `close` or the reader
/// removed the session.
fn close_console_after_child(map: &Mutex<HashMap<u64, Session>>, id: u64) {
    loop {
        let exited = match map.lock().unwrap().get_mut(&id) {
            None => return,
            Some(session) => match session.child.try_wait() {
                Ok(Some(_)) => Some(session.master.take()),
                Ok(None) => None,
                Err(e) => {
                    log::warn!("terminal {id}: the end of the child is not noticed: {e}");
                    return;
                }
            },
        };
        // The lock is free here.
        if let Some(master) = exited {
            drop(master);
            return;
        }
        std::thread::sleep(EXIT_POLL);
    }
}

fn finish(mut session: Session) {
    // Windows: before `attach` the reader does not read yet, and closing the console below may wait
    // until it does.
    if cfg!(windows) {
        session.go = None;
    }
    let _ = session.child.kill();
    let _ = session.child.wait();
    // Dropping the master ends the reader on Windows, where closing the console is what ends it.
    drop(session.input);
    drop(session.master);
    if let Some(handle) = session.reader.take() {
        // A grandchild that keeps the terminal open could hold the reader: do not wait for ever.
        let deadline = Instant::now() + JOIN_TIMEOUT;
        while !session.reader_done.load(Ordering::SeqCst) && Instant::now() < deadline {
            std::thread::sleep(Duration::from_millis(10));
        }
        if session.reader_done.load(Ordering::SeqCst) {
            let _ = handle.join();
        }
    }
}

fn size(rows: u16, cols: u16) -> PtySize {
    PtySize {
        rows: rows.max(1),
        cols: cols.max(1),
        pixel_width: 0,
        pixel_height: 0,
    }
}

pub(super) fn not_open(id: u64) -> String {
    format!("terminal {id} is not open")
}

#[cfg(all(test, windows))]
mod windows_tests;
