use super::super::{fetch, open_or_init, DOWNLOAD_LIMIT};
use super::transfer;
use crate::credentials::MemoryStore;
use crate::test_dir::TestDir;
use std::io::{BufRead as _, BufReader, Write as _};
use std::net::TcpListener;
use std::sync::mpsc;

/// A repository whose configuration names `proxy`, and the error of a fetch of `url` there.
fn fetch_through(proxy: &str, url: &str) -> String {
    let dir = TestDir::new("nixe-remote-proxy-");
    let repo = open_or_init(&dir.join("clone")).unwrap();
    repo.config().unwrap().set_str("http.proxy", proxy).unwrap();
    fetch(&repo, url, &MemoryStore::default(), DOWNLOAD_LIMIT).unwrap_err()
}

/// A proxy that refuses one request; returns its URL and the request line it got.
fn forbidding_proxy() -> (String, mpsc::Receiver<String>) {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let url = format!("http://{}", listener.local_addr().unwrap());
    let (seen, requests) = mpsc::channel();
    std::thread::spawn(move || {
        let (mut stream, _) = listener.accept().unwrap();
        // All headers: closing with unread bytes resets the connection.
        let mut lines = BufReader::new(&stream).lines().map_while(Result::ok);
        let _ = seen.send(lines.next().unwrap_or_default());
        lines.take_while(|h| !h.is_empty()).for_each(drop);
        let _ = stream.write_all(b"HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\n\r\n");
    });
    (url, requests)
}

#[test]
fn a_proxy_that_refuses_the_redirect_check_is_named() {
    let closed = TcpListener::bind("127.0.0.1:0").unwrap().local_addr();
    let closed = format!("http://{}", closed.unwrap());
    for proxy in [closed, forbidding_proxy().0] {
        let err = fetch_through(&proxy, "https://nixe.invalid/a/b");
        assert!(err.starts_with(&format!("proxy-failed:{proxy}: ")), "{err}");
    }
}

/// Without the redirect check, which would fail before libgit2 is reached.
#[test]
fn the_transfer_of_libgit2_goes_through_the_proxy() {
    let (proxy, requests) = forbidding_proxy();
    let dir = TestDir::new("nixe-remote-transfer-");
    let repo = open_or_init(&dir.join("clone")).unwrap();
    repo.config()
        .unwrap()
        .set_str("http.proxy", &proxy)
        .unwrap();
    let url = "https://nixe.invalid/a/b";

    let fetched = transfer(&repo, url, None, DOWNLOAD_LIMIT, &Default::default());

    assert!(fetched.is_err());
    let request = requests.try_recv().unwrap_or_default();
    assert!(
        request.starts_with("CONNECT nixe.invalid:443 "),
        "{request}"
    );
}
