//! Clone, fetch and push go through the proxy of the Git configuration or of the environment,
//! and one that does not let them through is named (#1981).

use super::*;
use crate::command_error::ErrorCode;
use crate::credentials::MemoryStore;
use crate::gitclone::clone_vault;
use crate::gitprovider::device::{DeviceHttp as _, UreqHttp};
use crate::gitsync::{err, pull_rebase_keeping_both, push, Stamp};
use crate::test_dir::TestDir;

use std::fs;
use std::io::{BufRead, BufReader, Write};
use std::net::{TcpListener, TcpStream};
use std::path::Path;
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
/// Set for the child process that signs in; unset in a normal run.
const SIGN_IN: &str = "NIXE_TEST_SIGN_IN";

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

/// Not a test of its own: the request of the test below, in a process with its own HOME.
#[test]
fn sign_in_in_a_process_of_its_own() {
    if std::env::var_os(SIGN_IN).is_some() {
        let url = "https://nixe.invalid/login/device/code";
        assert!(UreqHttp.post(url, &[("client_id", "c")]).is_err());
    }
}

#[test]
fn the_sign_in_takes_the_proxy_of_the_git_configuration() {
    let (proxy, seen) = answering_proxy("403 Forbidden");
    let home = tmp("sign-in-home");
    let config = format!("[http]\n\tproxy = {proxy}\n");
    fs::write(home.join(".gitconfig"), config).unwrap();
    let module = module_path!().split_once("::").unwrap().1;
    let mut child = Command::new(std::env::current_exe().unwrap());
    child.args([
        &format!("{module}::sign_in_in_a_process_of_its_own"),
        "--exact",
    ]);
    for name in ["all_proxy", "https_proxy", "http_proxy", "no_proxy"] {
        child.env_remove(name);
        child.env_remove(name.to_ascii_uppercase());
    }
    for name in ["HOME", "USERPROFILE", "XDG_CONFIG_HOME"] {
        child.env(name, home.join(""));
    }

    let out = child.env(SIGN_IN, "1").output().unwrap();

    assert!(out.status.success(), "{out:?}");
    assert!(tunnel_asked(&seen), "{seen:?}");
}

fn tmp(name: &str) -> TestDir {
    TestDir::new(&format!("nixe-proxy-{name}-"))
}

/// A repository with one commit whose configuration names `proxy` for its `origin` at
/// `UNREACHABLE`.
fn work_with_proxy(name: &str, proxy: &str) -> TestDir {
    let work = tmp(name);
    let repo = Repository::init(work.join("v")).unwrap();
    let tree = repo.index().unwrap().write_tree().unwrap();
    let tree = repo.find_tree(tree).unwrap();
    let sig = git2::Signature::now("T", "t@t").unwrap();
    repo.commit(Some("HEAD"), &sig, &sig, "init", &tree, &[])
        .unwrap();
    repo.remote("origin", UNREACHABLE).unwrap();
    repo.config().unwrap().set_str("http.proxy", proxy).unwrap();
    work
}

fn pull(dir: &Path) -> Result<(), git2::Error> {
    pull_rebase_keeping_both(dir, None, &Stamp::now()).map(|_| ())
}

#[test]
fn fetch_and_push_go_through_the_proxy_of_the_git_configuration() {
    let (proxy, seen) = answering_proxy("403 Forbidden");
    let work = work_with_proxy("proxy-config", &proxy);
    let dir = work.join("v");

    assert!(pull(&dir).is_err());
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
        for result in [pull(&dir).map_err(err), push(&dir, None).map_err(err)] {
            let error = result.unwrap_err();
            assert_eq!(error.code, ErrorCode::ProxyFailed, "{case}: {error}");
            assert_eq!(error.params["proxy"], proxy, "{case}");
            assert!(error.detail.contains(&proxy), "{case}: {error}");
        }
    }
}

/// The messages of WinHTTP, which is only in the Windows build.
#[test]
fn a_status_is_of_the_proxy_only_when_it_refuses_the_tunnel() {
    for message in [
        "request failed with status code: 403",
        "failed to parse supported auth schemes: x",
    ] {
        for (answer, of_the_proxy) in [("403 Forbidden", true), ("200 OK", false)] {
            let (proxy, seen) = answering_proxy(answer);
            let work = work_with_proxy("proxy-status", &proxy);
            let repo = Repository::open(work.join("v")).unwrap();
            let url = UNREACHABLE.replace("//", "//me:s3cret@");

            let error = explain(git2::Error::from_str(message), Some(&repo), None, &url);

            let expected = match of_the_proxy {
                true => failed(&proxy, message),
                false => message.to_owned(),
            };
            assert_eq!(error.message(), expected);
            assert!(tunnel_asked(&seen), "{seen:?}");
        }
    }
}

#[test]
fn the_login_of_a_proxy_is_not_in_the_error() {
    let proxy = closed_proxy();
    let with_login = proxy.replace("http://", "http://me:s3cret@");
    let work = work_with_proxy("proxy-secret", &with_login);

    let error = pull(&work.join("v")).map_err(err).unwrap_err();

    assert_eq!(error.code, ErrorCode::ProxyFailed, "{error}");
    assert_eq!(error.params["proxy"], proxy);
    assert!(!error.detail.contains("s3cret"), "{error}");
}

fn from_vars(url: &str, vars: &[(&str, &str)]) -> Option<String> {
    Target::of(url).unwrap().environment(|name| {
        vars.iter()
            .find(|(n, _)| *n == name)
            .map(|(_, value)| (*value).to_owned())
    })
}

#[test]
fn the_environment_variable_is_the_one_of_https() {
    let vars = [("HTTPS_PROXY", "s:1"), ("http_proxy", "p:2")];
    assert_eq!(from_vars("https://github.com/a/b", &vars).unwrap(), "s:1");
    let vars = [("https_proxy", "l:1"), ("HTTPS_PROXY", "s:1")];
    assert_eq!(from_vars("https://github.com/a/b", &vars).unwrap(), "l:1");
    assert_eq!(from_vars("https://github.com", &[]), None);
    assert!(Target::of("http://github.com/a/b").is_none());
}

#[test]
fn no_proxy_bypasses_hosts_domains_and_ports() {
    for (list, bypassed) in [
        ("*", true),
        ("github.com", true),
        ("x.org,github.com", true),
        (".github.com", true),
        ("*.github.com", true),
        (".com", true),
        ("github.com:443", true),
        ("github.com:8443", false),
        ("hub.com", false),
        ("", false),
    ] {
        let with_user = from_vars(
            "https://me@github.com/a/b.git",
            &[("https_proxy", "p:1"), ("no_proxy", list)],
        );
        assert_eq!(with_user == Some(String::new()), bypassed, "user: {list}");
        let vars = [("https_proxy", "p:1"), ("no_proxy", list)];
        let found = from_vars("https://github.com/a/b.git", &vars);
        assert_eq!(found == Some(String::new()), bypassed, "{list}");
    }
}

#[test]
fn the_git_configuration_is_read_from_the_most_specific_key() {
    let dir = tmp("config");
    let repo = Repository::init(dir.join("v")).unwrap();
    let mut config = repo.config().unwrap();
    let url = "https://nixe.invalid/a/b.git";
    for (key, proxy) in [
        ("http.proxy", "http://all:1"),
        ("http.https://nixe.invalid.proxy", "http://host:1"),
        ("http.https://nixe.invalid/a.proxy", "http://owner:1"),
        ("remote.origin.proxy", "http://remote:1"),
    ] {
        config.set_str(key, proxy).unwrap();
        assert_eq!(
            detect(Some(&repo), Some("origin"), url),
            Route::Proxy(proxy.to_owned()),
            "{key}"
        );
    }
    config.set_str("remote.origin.proxy", "").unwrap();
    assert_eq!(detect(Some(&repo), Some("origin"), url), Route::Direct);
    let local = detect(Some(&repo), None, "/a/local/path");
    assert_eq!(local, Route::Environment);
}

#[test]
fn a_shown_proxy_has_no_login() {
    for (proxy, expected) in [
        ("http://me:se/cr@t@proxy:8080/x", "http://proxy:8080"),
        ("me:secret@proxy:8080", "http://proxy:8080"),
        ("https://proxy", "https://proxy"),
    ] {
        assert_eq!(shown(proxy), expected);
    }
}

#[test]
fn the_http_client_goes_through_the_named_proxy() {
    let (proxy, seen) = answering_proxy("403 Forbidden");

    let sent = agent(ureq::Agent::config_builder(), &Route::Proxy(proxy))
        .get("https://nixe.invalid/")
        .call();

    assert!(sent.is_err());
    assert!(tunnel_asked(&seen), "{seen:?}");
}

#[test]
fn a_direct_route_drops_the_proxy_of_the_environment() {
    // What `ureq` reads from the environment is in the builder already.
    let from_environment = || {
        let proxy = ureq::Proxy::new("http://env.invalid:1").unwrap();
        ureq::Agent::config_builder().proxy(Some(proxy))
    };
    let direct = agent(from_environment(), &Route::Direct);
    assert!(direct.config().proxy().is_none());
    let unset = agent(from_environment(), &Route::Environment);
    assert!(unset.config().proxy().is_some());
}
