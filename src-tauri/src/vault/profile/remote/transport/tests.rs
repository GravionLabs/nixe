use super::super::{fetch, open_or_init, DOWNLOAD_LIMIT};
use super::transfer;
use crate::credentials::MemoryStore;
use crate::test_dir::TestDir;
use std::io::{Read as _, Write as _};
use std::net::TcpListener;
use std::sync::mpsc;

/// A repository whose configuration names `proxy`, and the error of a fetch of `url` there.
fn fetch_through(proxy: &str, url: &str) -> String {
    let dir = TestDir::new("nixe-remote-proxy-");
    let repo = open_or_init(&dir.join("clone")).unwrap();
    repo.config().unwrap().set_str("http.proxy", proxy).unwrap();
    fetch(&repo, url, &MemoryStore::default(), DOWNLOAD_LIMIT).unwrap_err()
}

#[test]
fn a_proxy_that_refuses_the_redirect_check_is_named() {
    let closed = TcpListener::bind("127.0.0.1:0").unwrap().local_addr();
    let forbidding = TcpListener::bind("127.0.0.1:0").unwrap();
    let forbidding_at = forbidding.local_addr().unwrap();
    std::thread::spawn(move || {
        let (mut stream, _) = forbidding.accept().unwrap();
        let _ = stream.read(&mut [0; 4096]);
        let _ = stream.write_all(b"HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\n\r\n");
    });
    for address in [closed.unwrap(), forbidding_at] {
        let proxy = format!("http://{address}");
        let err = fetch_through(&proxy, "https://nixe.invalid/a/b");
        assert!(err.starts_with(&format!("proxy-failed:{proxy}: ")), "{err}");
    }
}

/// Without the redirect check, which would fail before libgit2 is reached.
#[test]
fn the_transfer_of_libgit2_goes_through_the_proxy() {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let proxy = format!("http://{}", listener.local_addr().unwrap());
    let (seen, requests) = mpsc::channel();
    std::thread::spawn(move || {
        let (mut stream, _) = listener.accept().unwrap();
        let mut request = [0; 4096];
        let length = stream.read(&mut request).unwrap_or(0);
        let _ = seen.send(String::from_utf8_lossy(&request[..length]).into_owned());
        let _ = stream.write_all(b"HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\n\r\n");
    });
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
