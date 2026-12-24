//! A server that accepts the connection and never answers ends a remote operation with `network`
//! (#1829), and a slow one is waited for.

use super::*;
use crate::libgit2_options::apply_network_timeouts;

use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::sync::atomic::AtomicBool;
use std::sync::{mpsc, Once};
use std::thread;
use std::time::{Duration, Instant};

/// The limit of the tests, for the connection and for the silence.
const LIMIT: Duration = Duration::from_secs(2);
/// Far above the limit on a loaded machine, far below "for ever".
const PATIENCE: Duration = Duration::from_secs(30);

/// The limits are global to the process: every test here uses the same, set once. No other test
/// opens a connection that stays silent.
fn short_limits() {
    static ONCE: Once = Once::new();
    ONCE.call_once(|| apply_network_timeouts(LIMIT, LIMIT));
}

/// A server that runs `answer` on every connection and keeps it open; returns its `host:port`.
fn server(answer: impl Fn(&mut TcpStream) + Send + 'static) -> String {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let address = listener.local_addr().unwrap().to_string();
    thread::spawn(move || {
        let mut open = Vec::new();
        for mut stream in listener.incoming().flatten() {
            answer(&mut stream);
            open.push(stream);
        }
    });
    address
}

fn silent_server() -> String {
    server(|_| {})
}

/// A repository with one commit whose `origin` is `url`.
fn work_with_origin(name: &str, url: &str) -> TestDir {
    let (_bare, seed_url) = remote(name);
    let work = tmp(&format!("{name}-work"));
    clone(&seed_url, &work.join("v"), None).unwrap();
    let repo = Repository::open(work.join("v")).unwrap();
    repo.remote_set_url("origin", url).unwrap();
    work
}

/// Runs `op` on a thread of its own, so a hang fails the test instead of stopping the run.
fn within<T: Send + 'static>(op: impl FnOnce() -> T + Send + 'static) -> T {
    let (done, wait) = mpsc::channel();
    thread::spawn(move || done.send(op()));
    wait.recv_timeout(PATIENCE)
        .expect("the operation did not end")
}

#[test]
fn a_silent_server_ends_fetch_push_and_clone_with_network() {
    short_limits();
    // `https` stalls in the TLS handshake, which libgit2 reports with another class.
    for scheme in ["http", "https"] {
        let url = format!("{scheme}://{}/v.git", silent_server());
        let work = work_with_origin(&format!("silent-{scheme}"), &url);
        let dir = work.join("v");

        let fetch_dir = dir.clone();
        let fetched = within(move || pull_rebase(&fetch_dir, None).map_err(err));
        assert_eq!(
            fetched.map_err(|e| e.code),
            Err(ErrorCode::Network),
            "{url}"
        );

        let pushed = within(move || push(&dir, None).map_err(err));
        assert_eq!(pushed.map_err(|e| e.code), Err(ErrorCode::Network), "{url}");

        let parent = tmp(&format!("silent-{scheme}-clone"));
        let (into, from) = (parent.join(""), url.clone());
        let cloned = within(move || {
            crate::gitclone::clone_vault(
                &from,
                &into,
                &credentials::MemoryStore::default(),
                &AtomicBool::new(false),
                &mut |_| {},
            )
        });
        assert_eq!(cloned.map_err(|e| e.code), Err(ErrorCode::Network), "{url}");
        assert_eq!(fs::read_dir(&parent).unwrap().count(), 0);
    }
}

#[test]
fn a_sync_that_stalls_frees_the_vault_for_a_commit() {
    short_limits();
    let url = format!("http://{}/v.git", silent_server());
    let work = work_with_origin("stalled-sync", &url);
    let dir = work.join("v");

    let sync_dir = dir.clone();
    let error = within(move || {
        let store = credentials::MemoryStore::default();
        sync_vault(&sync_dir, Some(&ident()), &store)
    })
    .unwrap_err();
    assert_eq!(error.code, ErrorCode::Network, "{error}");

    fs::write(dir.join("b.md"), "two").unwrap();
    let started = Instant::now();
    crate::git::vault_commit(&dir, None, Some(&ident())).unwrap();
    assert!(started.elapsed() < crate::git::lock::TIMEOUT / 3);
}

#[test]
fn a_slow_answer_that_makes_progress_is_not_cut_off() {
    short_limits();
    const PIECES: usize = 8;
    let url = format!(
        "http://{}/v.git",
        server(|stream| {
            let mut request = [0; 4096];
            let _ = stream.read(&mut request);
            // The advertisement of an empty repository.
            let head = format!("{} capabilities^{{}}\0agent=test\n", "0".repeat(40));
            let body = format!(
                "001e# service=git-upload-pack\n0000{:04x}{head}0000",
                head.len() + 4
            );
            let answer = format!(
                "HTTP/1.1 200 OK\r\n\
                 Content-Type: application/x-git-upload-pack-advertisement\r\n\
                 Content-Length: {}\r\nConnection: close\r\n\r\n{body}",
                body.len()
            );
            for piece in answer.as_bytes().chunks(answer.len().div_ceil(PIECES)) {
                thread::sleep(LIMIT / 4);
                if stream.write_all(piece).is_err() {
                    return;
                }
            }
        })
    );
    let work = work_with_origin("slow", &url);
    let dir = work.join("v");

    let started = Instant::now();
    let pulled = within(move || pull_rebase(&dir, None).map_err(err));

    // The whole answer took longer than the limit, no pause in it did.
    assert!(started.elapsed() > LIMIT, "{:?}", started.elapsed());
    assert!(pulled.is_ok(), "{pulled:?}");
}
