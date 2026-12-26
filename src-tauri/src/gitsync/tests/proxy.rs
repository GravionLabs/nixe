//! Clone, fetch and push go through the proxy of the Git configuration or of the environment,
//! and one that does not let them through is named (#1981).

use super::*;
use crate::credentials::MemoryStore;
use crate::gitclone::clone_vault;

use std::io::{BufRead, BufReader, Write};
use std::net::{TcpListener, TcpStream};
use std::process::Command;
use std::sync::atomic::AtomicBool;
use std::sync::{Arc, Mutex};
use std::thread;

/// The name does not resolve, so only a proxy gets a request for it. `https`, as every remote of
/// the app: libgit2 asks the proxy for a tunnel (`CONNECT`). No test proxy opens one, as that
/// would need a server with a certificate the system trusts.
const UNREACHABLE: &str = "https://nixe.invalid/vault.git";
const TUNNEL: &str = "CONNECT nixe.invalid:443 ";
/// Where the child process clones into; unset in a normal run.
const CLONE_INTO: &str = "NIXE_TEST_CLONE_INTO";

/// The first line of a request, once its headers are read.
fn request_line(stream: &TcpStream) -> String {
    let mut lines = BufReader::new(stream).lines().map_while(Result::ok);
    let first = lines.next().unwrap_or_default();
    lines.by_ref().take_while(|h| !h.is_empty()).for_each(drop);
    first
}

/// A proxy that gives `answer` to every request; returns its URL and the request lines it got.
fn answering_proxy(answer: &'static str) -> (String, Arc<Mutex<Vec<String>>>) {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let url = format!("http://{}", listener.local_addr().unwrap());
    let seen = Arc::new(Mutex::new(Vec::new()));
    let log = seen.clone();
    thread::spawn(move || {
        for mut stream in listener.incoming().flatten() {
            log.lock().unwrap().push(request_line(&stream));
            let answer =
                format!("HTTP/1.1 {answer}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");
            let _ = stream.write_all(answer.as_bytes());
        }
    });
    (url, seen)
}

fn tunnel_asked(seen: &Mutex<Vec<String>>) -> bool {
    let seen = seen.lock().unwrap();
    seen.first().is_some_and(|line| line.starts_with(TUNNEL))
}

/// A proxy where nothing listens.
fn closed_proxy() -> String {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    format!("http://{}", listener.local_addr().unwrap())
}

/// Not a test of its own: the clone of the tests below, in a process whose environment they set.
#[test]
fn clone_in_a_process_of_its_own() {
    let Ok(into) = std::env::var(CLONE_INTO) else {
        return;
    };
    let cloned = clone_vault(
        UNREACHABLE,
        Path::new(&into),
        &MemoryStore::default(),
        &AtomicBool::new(false),
        &mut |_| {},
    );
    match cloned {
        Ok(_) => println!("CLONED"),
        Err(e) => println!(
            "FAILED {} {}",
            e.code.as_str(),
            e.params.get("proxy").map_or("-", String::as_str)
        ),
    }
}

/// Clones `UNREACHABLE` in a child process whose only proxy variables are `vars`; returns its
/// report.
fn cloned_with(into: &Path, vars: &[(&str, &str)]) -> String {
    let module = module_path!().split_once("::").unwrap().1;
    let mut child = Command::new(std::env::current_exe().unwrap());
    child.args([
        &format!("{module}::clone_in_a_process_of_its_own"),
        "--exact",
        "--nocapture",
    ]);
    for name in ["https_proxy", "no_proxy"] {
        child.env_remove(name);
        child.env_remove(name.to_ascii_uppercase());
    }
    child.envs(vars.iter().copied()).env(CLONE_INTO, into);
    let out = child.output().unwrap();
    String::from_utf8_lossy(&out.stdout).into_owned()
}

#[test]
fn a_clone_goes_through_the_proxy_of_the_environment() {
    let (proxy, seen) = answering_proxy("403 Forbidden");

    let without = tmp("proxy-env-without");
    let report = cloned_with(&without.join(""), &[]);
    assert!(report.contains("FAILED network -"), "{report}");
    assert!(seen.lock().unwrap().is_empty());

    let with = tmp("proxy-env-with");
    let report = cloned_with(&with.join(""), &[("https_proxy", &proxy)]);
    assert!(tunnel_asked(&seen), "{seen:?}");
    assert!(
        report.contains(&format!("FAILED proxy-failed {proxy}")),
        "{report}"
    );
}

#[test]
fn a_clone_names_the_proxy_that_refuses_the_connection() {
    let proxy = closed_proxy();
    let into = tmp("proxy-clone-refused");
    let report = cloned_with(&into.join(""), &[("https_proxy", &proxy)]);
    assert!(
        report.contains(&format!("FAILED proxy-failed {proxy}")),
        "{report}"
    );
    assert_eq!(fs::read_dir(into.join("")).unwrap().count(), 0);
}

/// A work repository whose configuration names `proxy` for its `origin` at `UNREACHABLE`.
fn work_with_proxy(name: &str, proxy: &str) -> TestDir {
    let (_bare, seed_url) = remote(name);
    let work = tmp(&format!("{name}-work"));
    clone(&seed_url, &work.join("v"), None).unwrap();
    let repo = Repository::open(work.join("v")).unwrap();
    repo.remote_set_url("origin", UNREACHABLE).unwrap();
    repo.config().unwrap().set_str("http.proxy", proxy).unwrap();
    work
}

#[test]
fn fetch_and_push_go_through_the_proxy_of_the_git_configuration() {
    let (proxy, seen) = answering_proxy("403 Forbidden");
    let work = work_with_proxy("proxy-config", &proxy);
    let dir = work.join("v");

    assert!(pull_rebase(&dir, None).is_err());
    assert!(tunnel_asked(&seen), "{seen:?}");

    seen.lock().unwrap().clear();
    assert!(push(&dir, None).is_err());
    assert!(tunnel_asked(&seen), "{seen:?}");
}

#[test]
fn fetch_and_push_name_the_proxy_that_does_not_let_them_through() {
    let basic = "407 Proxy Authentication Required\r\nProxy-Authenticate: Basic realm=\"p\"";
    for (case, proxy) in [
        ("closed", closed_proxy()),
        ("forbidden", answering_proxy("403 Forbidden").0),
        (
            "login",
            answering_proxy("407 Proxy Authentication Required").0,
        ),
        ("basic", answering_proxy(basic).0),
    ] {
        let work = work_with_proxy(&format!("proxy-{case}"), &proxy);
        let dir = work.join("v");
        for result in [
            pull_rebase(&dir, None).map(|_| ()).map_err(err),
            push(&dir, None).map_err(err),
        ] {
            let error = result.unwrap_err();
            assert_eq!(error.code, ErrorCode::ProxyFailed, "{case}: {error}");
            assert_eq!(error.params["proxy"], proxy, "{case}");
            assert!(error.detail.contains(&proxy), "{case}: {error}");
        }
    }
}

#[test]
fn the_login_of_a_proxy_is_not_in_the_error() {
    let proxy = closed_proxy();
    let with_login = proxy.replace("http://", "http://me:s3cret@");
    let work = work_with_proxy("proxy-secret", &with_login);

    let error = pull_rebase(&work.join("v"), None).map_err(err).unwrap_err();

    assert_eq!(error.code, ErrorCode::ProxyFailed, "{error}");
    assert_eq!(error.params["proxy"], proxy);
    assert!(!error.detail.contains("s3cret"), "{error}");
}
