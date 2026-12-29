//! A token goes only to the hosts an operation was started with.

use super::*;
use crate::credentials::MemoryStore;
use crate::gitprovider::Hosts;
use std::io::{BufRead as _, BufReader, Write as _};
use std::net::TcpListener;

fn enterprise() -> Hosts {
    Hosts::new(&["ghe.example.com".into()], "")
}

#[test]
fn a_configured_enterprise_host_gets_the_token_and_another_does_not() {
    let store = MemoryStore::default();
    for host in ["ghe.example.com", "other.example.com"] {
        store.set(host, "ghe-secret").unwrap();
    }
    let token_for = |url: &str, hosts: &Hosts| {
        let tokens = Tokens {
            hosts,
            store: &store,
        };
        with_auth(url, tokens, |auth| Ok(auth.map(|a| a.token.clone())))
    };
    assert_eq!(
        token_for("https://ghe.example.com/a/b.git", &enterprise()),
        Ok(Some("ghe-secret".to_owned()))
    );
    // A host that is not configured never gets a token: the operation runs without one.
    assert_eq!(
        token_for("https://other.example.com/a/b.git", &enterprise()),
        Ok(None)
    );
    assert_eq!(
        token_for("https://ghe.example.com/a/b.git", &Hosts::default()),
        Ok(None)
    );
}

#[test]
fn the_credential_is_only_for_the_hosts_of_the_operation() {
    let url = "https://ghe.example.com/a/b.git";
    let auth = Auth::new("secret".into(), enterprise());
    assert!(auth.credential(url).is_ok());
    for (hosts, url) in [
        (enterprise(), "https://other.example.com/a/b.git"),
        (Hosts::default(), url),
    ] {
        let refused = Auth::new("secret".into(), hosts).credential(url);
        let message = refused.err().expect(url).message().to_owned();
        assert!(
            message.starts_with("refusing to send credentials"),
            "{message}"
        );
    }
}

/// libgit2 asks the callback for a credential when the server answers with 401.
#[test]
fn a_server_that_is_not_allowed_and_asks_for_a_login_gets_no_token() {
    let server = TcpListener::bind("127.0.0.1:0").unwrap();
    let url = format!("http://{}/a/b.git", server.local_addr().unwrap());
    std::thread::spawn(move || {
        for stream in server.incoming() {
            let mut stream = stream.unwrap();
            // All headers: closing with unread bytes resets the connection.
            let lines = BufReader::new(&stream).lines().map_while(Result::ok);
            lines.take_while(|h| !h.is_empty()).for_each(drop);
            let _ = stream.write_all(
                b"HTTP/1.1 401 Unauthorized\r\nWWW-Authenticate: Basic realm=\"x\"\r\nContent-Length: 0\r\nConnection: close\r\n\r\n",
            );
        }
    });
    let auth = Auth::new("secret".into(), enterprise());
    let dir = tmp("not-allowed");
    let error = clone(&url, &dir.join("v"), Some(&auth)).unwrap_err();
    assert!(
        error.message().starts_with("refusing to send credentials"),
        "{error}"
    );
    assert!(!auth.rejected(), "the token was offered");
}
