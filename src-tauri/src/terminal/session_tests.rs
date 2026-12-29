//! The PTY sessions: output, input, closing and reaping. They run `sh`, so on Unix only.

use super::*;
use crate::test_dir::TestDir;
use std::sync::mpsc;

pub(super) fn collect(rx: &mpsc::Receiver<(u64, Event)>) -> (String, bool) {
    let mut out = Vec::new();
    let mut exited = false;
    let deadline = Instant::now() + Duration::from_secs(10);
    while Instant::now() < deadline {
        match rx.recv_timeout(Duration::from_millis(100)) {
            Ok((_, Event::Output(b))) => out.extend(b),
            Ok((_, Event::Exit)) => {
                exited = true;
                break;
            }
            Err(_) => {}
        }
    }
    (String::from_utf8_lossy(&out).into_owned(), exited)
}

fn open_sh(sessions: &Sessions, script: &str, cwd: &Path) -> (u64, mpsc::Receiver<(u64, Event)>) {
    let (tx, rx) = mpsc::channel();
    let tx = Mutex::new(tx);
    let shell = Shell {
        program: "/bin/sh".into(),
        args: vec!["-c".into(), script.into()],
        path: None,
        env: Vec::new(),
    };
    let id = sessions
        .open(&shell, cwd, 24, 80, move |id, e| {
            let _ = tx.lock().unwrap().send((id, e));
        })
        .unwrap();
    sessions.attach(id).unwrap();
    (id, rx)
}

#[test]
fn started_cli_runs_with_the_given_path() {
    let sessions = Sessions::default();
    let (tx, rx) = mpsc::channel();
    let tx = Mutex::new(tx);
    let shell = Shell {
        program: "/bin/sh".into(),
        args: vec!["-c".into(), "echo p=$PATH".into()],
        path: Some("/only/here".into()),
        env: Vec::new(),
    };
    let id = sessions
        .open(&shell, &std::env::temp_dir(), 24, 80, move |id, e| {
            let _ = tx.lock().unwrap().send((id, e));
        })
        .unwrap();
    sessions.attach(id).unwrap();
    let (out, _) = collect(&rx);
    assert!(out.contains("p=/only/here"), "{out}");
}

#[test]
fn short_lived_command_streams_output_and_ends() {
    let sessions = Sessions::default();
    // Only a working directory that exists; nothing is created in it.
    let cwd = std::env::temp_dir();
    let (id, rx) = open_sh(&sessions, "echo nixe-terminal-ok", &cwd);
    let (out, exited) = collect(&rx);
    assert!(out.contains("nixe-terminal-ok"), "{out:?}");
    assert!(exited);
    assert!(sessions.close(id).is_err());
}

#[test]
fn runs_in_the_given_directory() {
    let sessions = Sessions::default();
    let dir = TestDir::new("nixe-term-cwd-");
    let (_, rx) = open_sh(&sessions, "pwd", &dir);
    let (out, _) = collect(&rx);
    let name = dir.file_name().unwrap().to_string_lossy().into_owned();
    assert!(out.contains(&name), "{out:?}");
}

#[test]
fn input_reaches_the_shell_and_resize_works() {
    let sessions = Sessions::default();
    let (id, rx) = open_sh(&sessions, "read x; echo got-$x", &std::env::temp_dir());
    sessions.resize(id, 40, 100).unwrap();
    sessions.write(id, b"abc\n").unwrap();
    let (out, _) = collect(&rx);
    assert!(out.contains("got-abc"), "{out:?}");
}

#[test]
fn close_kills_a_running_child_and_ends_the_reader() {
    let sessions = Sessions::default();
    let (id, rx) = open_sh(&sessions, "sleep 60", &std::env::temp_dir());
    sessions.close(id).unwrap();
    let (_, exited) = collect(&rx);
    assert!(exited, "the reader thread must report the end");
    assert_eq!(sessions.len(), 0);
}

#[test]
fn closing_twice_or_writing_after_close_is_an_error() {
    let sessions = Sessions::default();
    let (id, _rx) = open_sh(&sessions, "sleep 60", &std::env::temp_dir());
    sessions.close(id).unwrap();
    assert!(sessions.close(id).is_err());
    assert!(sessions.write(id, b"x").is_err());
    assert!(sessions.resize(id, 10, 10).is_err());
    assert!(sessions.close(999).is_err());
}

#[test]
fn close_all_ends_every_session() {
    let sessions = Sessions::default();
    let (_, rx1) = open_sh(&sessions, "sleep 60", &std::env::temp_dir());
    let (_, rx2) = open_sh(&sessions, "sleep 60", &std::env::temp_dir());
    sessions.close_all();
    assert_eq!(sessions.len(), 0);
    assert!(collect(&rx1).1 && collect(&rx2).1);
}

/// Reads the events until the output contains `marker`.
fn wait_for(rx: &mpsc::Receiver<(u64, Event)>, marker: &str) {
    let mut out = Vec::new();
    while !String::from_utf8_lossy(&out).contains(marker) {
        match rx.recv_timeout(Duration::from_secs(20)).unwrap() {
            (_, Event::Output(bytes)) => out.extend(bytes),
            (_, Event::Exit) => panic!("the session ended before “{marker}”"),
        }
    }
}

/// Whether the process table still has `pid`; a zombie counts.
fn process_exists(pid: &str) -> bool {
    std::process::Command::new("ps")
        .args(["-o", "pid=", "-p", pid])
        .output()
        .unwrap()
        .status
        .success()
}

#[test]
fn a_session_whose_child_exits_is_removed_and_the_child_reaped() {
    let sessions = Sessions::default();
    let (id, rx) = open_sh(&sessions, "echo $$; exit 0", &std::env::temp_dir());
    let (out, exited) = collect(&rx);
    assert!(exited, "{out:?}");
    let pid = out.trim().to_string();
    assert_eq!(sessions.len(), 0);
    assert!(!process_exists(&pid), "child {pid} was not reaped");
    // The close call of the frontend comes after: there is nothing left to close.
    assert_eq!(sessions.close(id), Err(not_open(id)));
}

#[test]
fn a_write_to_a_child_that_does_not_read_blocks_nothing() {
    let sessions = Arc::new(Sessions::default());
    let script = "stty raw -echo; echo ready; exec sleep 60";
    let (stuck, rx) = open_sh(&sessions, script, &std::env::temp_dir());
    wait_for(&rx, "ready");
    let (done, wait) = mpsc::channel();
    let writer = sessions.clone();
    std::thread::spawn(move || {
        let first = writer.write(stuck, &vec![b'x'; 4 * 1024 * 1024]);
        let second = writer.write(stuck, b"y");
        let resize = writer.resize(stuck, 30, 90);
        let close = writer.close(stuck);
        let _ = done.send((first, second, resize, close));
    });
    let results = wait
        .recv_timeout(Duration::from_secs(20))
        .expect("a write blocked");
    assert_eq!(results, (Ok(()), Ok(()), Ok(()), Ok(())));
    assert_eq!(sessions.len(), 0);
}

#[test]
fn written_input_reaches_the_child_in_order() {
    let sessions = Sessions::default();
    let script = "stty -echo; echo ready; read a; read b; echo \"got:$a$b\"";
    let (id, rx) = open_sh(&sessions, script, &std::env::temp_dir());
    wait_for(&rx, "ready");
    sessions.write(id, b"one\n").unwrap();
    sessions.write(id, b"two\n").unwrap();
    let (out, _) = collect(&rx);
    assert!(out.contains("got:onetwo"), "{out:?}");
}
