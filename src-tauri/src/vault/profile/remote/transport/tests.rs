use super::super::{fetch, open_or_init, DOWNLOAD_LIMIT};
use crate::credentials::MemoryStore;
use crate::test_dir::TestDir;
use std::io::{Read as _, Write as _};
use std::net::TcpListener;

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
