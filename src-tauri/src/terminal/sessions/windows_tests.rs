//! The PTY sessions on Windows, where the output of a ConPTY ends with the console and not with
//! the child (#1759). They run `cmd.exe`.

use super::*;
use std::sync::mpsc::{self, Receiver, RecvTimeoutError, TryRecvError};

const TIMEOUT: Duration = Duration::from_secs(30);

/// `portable-pty` creates the console with `PSEUDOCONSOLE_INHERIT_CURSOR`: the host asks for the
/// cursor position and may hold the child back until the terminal answers.
const CURSOR_QUERY: &str = "\x1b[6n";
const CURSOR_REPLY: &[u8] = b"\x1b[1;1R";

fn open_cmd(sessions: &Sessions, args: &[&str]) -> (u64, Receiver<(u64, Event)>) {
    let (tx, rx) = mpsc::channel();
    let tx = Mutex::new(tx);
    let shell = Shell {
        program: "cmd.exe".into(),
        args: args.iter().map(|a| a.to_string()).collect(),
        path: None,
        env: Vec::new(),
    };
    // Only a working directory that exists; nothing is created in it.
    let id = sessions
        .open(&shell, &std::env::temp_dir(), 24, 80, move |id, e| {
            let _ = tx.lock().unwrap().send((id, e));
        })
        .unwrap();
    (id, rx)
}

/// Reads output into `out`, answering the cursor query, until `done` holds (`false`) or the
/// session reports its end (`true`).
fn read_until(
    sessions: &Sessions,
    rx: &Receiver<(u64, Event)>,
    out: &mut Vec<u8>,
    done: impl Fn(&str) -> bool,
) -> bool {
    let deadline = Instant::now() + TIMEOUT;
    let mut answered = false;
    loop {
        let text = String::from_utf8_lossy(out).into_owned();
        if !answered && text.contains(CURSOR_QUERY) {
            // The session may be gone already: then nobody waits for the reply.
            // A test has one session, the first of its `Sessions`.
            let _ = sessions.write(1, CURSOR_REPLY);
            answered = true;
        }
        if done(&text) {
            return false;
        }
        match rx.recv_timeout(deadline.saturating_duration_since(Instant::now())) {
            Ok((_, Event::Output(bytes))) => out.extend(bytes),
            Ok((_, Event::Exit)) => return true,
            Err(e) => panic!("no end of the session ({e}), output: {text:?}"),
        }
    }
}

/// After an exit: the reader thread ends, and with it the sink, without sending anything more.
fn assert_nothing_more(rx: &Receiver<(u64, Event)>) {
    assert_eq!(
        rx.recv_timeout(TIMEOUT),
        Err(RecvTimeoutError::Disconnected)
    );
}

#[test]
fn a_session_whose_child_exits_is_removed_and_reports_one_exit() {
    let sessions = Sessions::default();
    let (id, rx) = open_cmd(&sessions, &["/d", "/c", "echo nixe-marker"]);
    sessions.attach(id).unwrap();
    let mut out = Vec::new();
    assert!(read_until(&sessions, &rx, &mut out, |_| false));
    assert_eq!(sessions.len(), 0);
    let text = String::from_utf8_lossy(&out);
    assert!(text.contains("nixe-marker"), "{text:?}");
    assert_nothing_more(&rx);
    assert_eq!(sessions.close(id), Err(not_open(id)));
}

#[test]
fn closing_a_running_child_ends_the_reader_with_one_exit() {
    let sessions = Sessions::default();
    let (id, rx) = open_cmd(&sessions, &["/d", "/k", "echo nixe-ready"]);
    sessions.attach(id).unwrap();
    let mut out = Vec::new();
    let exited = read_until(&sessions, &rx, &mut out, |text| text.contains("nixe-ready"));
    assert!(!exited, "cmd /k must go on running");
    sessions.close(id).unwrap();
    assert_eq!(sessions.len(), 0);
    assert!(read_until(&sessions, &rx, &mut out, |_| false));
    assert_nothing_more(&rx);
}

#[test]
fn a_child_that_exits_before_attach_is_reported_after_it() {
    let sessions = Sessions::default();
    let (id, rx) = open_cmd(&sessions, &["/d", "/c", "echo nixe-early"]);
    // The query cannot be seen before attach: the reply waits in the input of the console.
    sessions.write(id, CURSOR_REPLY).unwrap();
    let exited = || {
        let mut map = sessions.map.lock().unwrap();
        let session = map.get_mut(&id).expect("reaped before attach");
        session.child.try_wait().unwrap().is_some()
    };
    let deadline = Instant::now() + TIMEOUT;
    while !exited() {
        assert!(Instant::now() < deadline, "the child did not exit");
        std::thread::sleep(Duration::from_millis(10));
    }
    // Long enough for the console to be closed, if something were to send then.
    std::thread::sleep(Duration::from_millis(500));
    assert_eq!(rx.try_recv(), Err(TryRecvError::Empty));
    sessions.attach(id).unwrap();
    let mut out = Vec::new();
    assert!(read_until(&sessions, &rx, &mut out, |_| false));
    let text = String::from_utf8_lossy(&out);
    assert!(text.contains("nixe-early"), "{text:?}");
    assert_nothing_more(&rx);
}

#[test]
fn closing_before_attach_does_not_wait_for_the_reader_timeout() {
    let sessions = Sessions::default();
    let (id, rx) = open_cmd(&sessions, &["/d", "/k"]);
    let started = Instant::now();
    sessions.close(id).unwrap();
    let took = started.elapsed();
    assert!(took < JOIN_TIMEOUT, "close took {took:?}");
    let mut out = Vec::new();
    assert!(read_until(&sessions, &rx, &mut out, |_| false));
    assert_nothing_more(&rx);
}
