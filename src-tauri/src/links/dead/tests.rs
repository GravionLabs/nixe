use super::*;
use crate::test_dir::TestDir;
use std::io::{BufRead, BufReader, Write};
use std::net::TcpListener;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Arc;

/// A local HTTP server: `/ok` 200, `/gone` 404, `/removed` 410, `/nohead` 405 for HEAD and
/// 200 for GET, `/slow` never answers, `/wayback` answers the availability API.
struct Server {
    base: String,
    hits: Arc<AtomicUsize>,
}

fn serve() -> Server {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let base = format!("http://{}", listener.local_addr().unwrap());
    let hits = Arc::new(AtomicUsize::new(0));
    let counter = hits.clone();
    let snapshot_url = "http://web.archive.org/web/2020/https://gone.example/";
    std::thread::spawn(move || {
        for stream in listener.incoming() {
            let Ok(mut stream) = stream else { continue };
            counter.fetch_add(1, Ordering::SeqCst);
            std::thread::spawn(move || {
                let mut line = String::new();
                BufReader::new(stream.try_clone().unwrap())
                    .read_line(&mut line)
                    .unwrap();
                let mut parts = line.split_whitespace();
                let (method, target) = (parts.next().unwrap(), parts.next().unwrap());
                let (status, body) = match target.split('?').next().unwrap() {
                    "/ok" => ("200 OK", String::new()),
                    "/gone" => ("404 Not Found", String::new()),
                    "/removed" => ("410 Gone", String::new()),
                    "/nohead" if method == "HEAD" => ("405 Method Not Allowed", String::new()),
                    "/nohead" => ("200 OK", String::new()),
                    "/wayback" if target.contains("gone.example") => (
                        "200 OK",
                        format!(
                            r#"{{"archived_snapshots":{{"closest":{{"available":true,"url":"{snapshot_url}"}}}}}}"#
                        ),
                    ),
                    "/wayback" => ("200 OK", r#"{"archived_snapshots":{}}"#.to_string()),
                    "/slow" => {
                        std::thread::sleep(Duration::from_secs(3));
                        return;
                    }
                    _ => ("500 Internal Server Error", String::new()),
                };
                let _ = write!(
                    stream,
                    "HTTP/1.1 {status}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                    if method == "HEAD" { 0 } else { body.len() },
                    if method == "HEAD" { "" } else { &body }
                );
            });
        }
    });
    Server { base, hits }
}

fn settings(server: &Server) -> Settings {
    Settings {
        concurrency: 2,
        host_delay: Duration::from_millis(1),
        timeout: Duration::from_millis(150),
        wayback_api: format!("{}/wayback?url=", server.base),
    }
}

fn note(path: &str, url: String) -> LinkNote {
    LinkNote {
        path: path.into(),
        url,
    }
}

fn at(s: &str) -> DateTime<FixedOffset> {
    DateTime::parse_from_rfc3339(s).unwrap()
}

/// A cache file in a directory of its own, which is removed when the guard drops.
fn cache_file(name: &str) -> (TestDir, PathBuf) {
    let dir = TestDir::new(&format!("nixe-dead-{name}-"));
    let file = dir.join("link-check").join("v.json");
    (dir, file)
}

#[test]
fn alive_dead_and_timeout() {
    let server = serve();
    let notes = vec![
        note("a.md", format!("{}/ok", server.base)),
        note("b.md", format!("{}/gone", server.base)),
        note("c.md", format!("{}/removed", server.base)),
        note("d.md", format!("{}/slow", server.base)),
        note("e.md", format!("{}/nohead", server.base)),
        note("f.md", format!("{}/error", server.base)),
    ];
    let dead = check(
        &notes,
        &cache_file("kinds").1,
        false,
        &settings(&server),
        at("2026-11-24T10:00:00+00:00"),
    )
    .unwrap();
    let found: Vec<(&str, &str)> = dead
        .iter()
        .map(|d| (d.source.as_str(), d.reason.as_str()))
        .collect();
    // 200, 405 then GET 200 and a 500 are not dead.
    assert_eq!(
        found,
        [("b.md", "404"), ("c.md", "410"), ("d.md", "timeout")]
    );
    assert_eq!(dead[0].snapshot, None);
}

#[test]
fn dns_failure_is_dead_and_gets_a_snapshot() {
    let server = serve();
    let url = "http://gone.example.invalid/".to_string();
    let notes = vec![note("a.md", url.clone())];
    // The lookup of the snapshot answers for `gone.example`, which the encoded URL holds.
    let s = Settings {
        wayback_api: format!("{}/wayback?url=", server.base),
        ..settings(&server)
    };
    let dead = check(
        &notes,
        &cache_file("dns").1,
        false,
        &s,
        at("2026-11-24T10:00:00+00:00"),
    )
    .unwrap();
    assert_eq!(dead.len(), 1);
    assert_eq!(dead[0].reason, "dns");
    assert_eq!(
        dead[0].snapshot.as_deref(),
        Some("http://web.archive.org/web/2020/https://gone.example/")
    );
}

/// A probe without a network or a server: `gone` hosts do not exist, `busy` hosts get a
/// temporary resolver failure, `down` as a whole fails every lookup, the rest answers 200.
fn fake(url: &str, _get: bool, _timeout: Duration) -> Probe {
    match host_of(url).unwrap().split('.').next().unwrap() {
        "gone" => Probe::NoHost,
        "busy" => Probe::Unresolved,
        _ => Probe::Status(200),
    }
}

/// Settings whose Wayback API cannot be reached.
fn no_wayback() -> Settings {
    Settings {
        host_delay: Duration::from_millis(1),
        timeout: Duration::from_millis(150),
        wayback_api: "not an address ".to_string(),
        ..Settings::default()
    }
}

#[test]
fn without_a_network_no_link_is_dead_and_the_cache_stays() {
    let (_dir, cache) = cache_file("offline");
    let notes = vec![
        note("a.md", "https://one.example/".into()),
        note("b.md", "https://two.example/".into()),
        // An address of this machine answers without a network.
        note("c.md", "http://127.0.0.1:8080/".into()),
    ];
    let first = at("2026-11-24T10:00:00+00:00");
    check_with(&notes, &cache, false, &no_wayback(), first, &fake).unwrap();
    let before = std::fs::read_to_string(&cache).unwrap();

    for failure in [Probe::NoHost, Probe::Unresolved, Probe::Timeout] {
        let down = |url: &str, _: bool, _: Duration| match host_of(url).unwrap().as_str() {
            "127.0.0.1:8080" => Probe::Status(200),
            _ => failure.clone(),
        };
        let later = at("2026-12-24T10:00:00+00:00");
        let result = check_with(&notes, &cache, true, &no_wayback(), later, &down);
        assert_eq!(result, Err(OFFLINE.to_string()));
        assert_eq!(std::fs::read_to_string(&cache).unwrap(), before);
    }
}

#[test]
fn when_all_hosts_time_out_no_link_is_dead_and_nothing_is_written() {
    let (_dir, cache) = cache_file("hanging");
    let notes = vec![
        note("a.md", "https://one.example/".into()),
        note("b.md", "https://two.example/".into()),
    ];
    let hangs = |_: &str, _: bool, _: Duration| Probe::Timeout;
    let now = at("2026-11-24T10:00:00+00:00");
    let result = check_with(&notes, &cache, false, &no_wayback(), now, &hangs);
    assert_eq!(result, Err(OFFLINE.to_string()));
    assert!(!cache.exists());
}

#[test]
fn a_timeout_among_reached_hosts_is_dead() {
    let (_dir, cache) = cache_file("one-hanging");
    let notes = vec![
        note("a.md", "https://one.example/".into()),
        note("b.md", "https://slow.example/".into()),
    ];
    let probe = |url: &str, get: bool, t: Duration| match host_of(url).unwrap().as_str() {
        "slow.example" => Probe::Timeout,
        _ => fake(url, get, t),
    };
    let now = at("2026-11-24T10:00:00+00:00");
    let dead = check_with(&notes, &cache, false, &no_wayback(), now, &probe).unwrap();
    assert_eq!(dead.len(), 1);
    assert_eq!(
        (dead[0].source.as_str(), dead[0].reason.as_str()),
        ("b.md", "timeout")
    );
}

#[test]
fn one_missing_host_among_reached_ones_is_dead() {
    let (_dir, cache) = cache_file("one-of-several");
    let notes = vec![
        note("a.md", "https://one.example/".into()),
        note("b.md", "https://gone.example/".into()),
    ];
    let now = at("2026-11-24T10:00:00+00:00");
    let dead = check_with(&notes, &cache, false, &no_wayback(), now, &fake).unwrap();
    assert_eq!(dead.len(), 1);
    assert_eq!(
        (dead[0].source.as_str(), dead[0].reason.as_str()),
        ("b.md", "dns")
    );
}

#[test]
fn a_temporary_resolver_failure_is_not_cached() {
    let (_dir, cache) = cache_file("temporary");
    let notes = vec![
        note("a.md", "https://one.example/".into()),
        note("b.md", "https://busy.example/".into()),
    ];
    let now = at("2026-11-24T10:00:00+00:00");
    let dead = check_with(&notes, &cache, false, &no_wayback(), now, &fake).unwrap();
    assert_eq!(dead, []);
    let stored = load_cache(&cache);
    assert!(stored.urls.contains_key("https://one.example/"));
    assert!(!stored.urls.contains_key("https://busy.example/"));
}

#[cfg(desktop)]
#[test]
fn resolver_messages() {
    let linux = "failed to lookup address information: Temporary failure in name resolution";
    assert!(is_temporary_dns_failure(
        &std::io::Error::other(linux),
        false
    ));
    let missing = "failed to lookup address information: Name or service not known";
    assert!(!is_temporary_dns_failure(
        &std::io::Error::other(missing),
        false
    ));
    assert!(is_dns_failure(missing));
}

#[cfg(desktop)]
#[test]
fn the_windows_code_of_a_temporary_resolver_failure() {
    let again = std::io::Error::from_raw_os_error(11002);
    assert!(is_temporary_dns_failure(&again, true));
    assert!(!is_temporary_dns_failure(&again, false));
    // `WSAHOST_NOT_FOUND`: the host does not exist.
    let missing = std::io::Error::from_raw_os_error(11001);
    assert!(!is_temporary_dns_failure(&missing, true));
}

#[test]
fn hosts_that_answer_without_a_network() {
    for host in [
        "localhost",
        "localhost:8080",
        "127.0.0.1:80",
        "[::1]:80",
        "10.0.0.1",
    ] {
        assert!(!needs_network(host), "{host}");
    }
    assert!(needs_network("example.com") && needs_network("example.com:8080"));
}

#[test]
fn cached_results_are_kept_for_seven_days_unless_forced() {
    let server = serve();
    let (_dir, cache) = cache_file("cache");
    let notes = vec![note("b.md", format!("{}/gone", server.base))];
    let s = settings(&server);
    let first = at("2026-11-24T10:00:00+00:00");
    check(&notes, &cache, false, &s, first).unwrap();
    // HEAD of the check plus the (empty) snapshot lookup.
    let after_first = server.hits.load(Ordering::SeqCst);
    assert_eq!(after_first, 2);

    let again = check(&notes, &cache, false, &s, at("2026-11-30T10:00:00+00:00")).unwrap();
    assert_eq!(server.hits.load(Ordering::SeqCst), after_first);
    assert_eq!(again[0].checked, first.to_rfc3339());

    check(&notes, &cache, false, &s, at("2026-12-01T10:00:01+00:00")).unwrap();
    assert_eq!(server.hits.load(Ordering::SeqCst), after_first * 2);

    check(&notes, &cache, true, &s, at("2026-12-01T10:00:02+00:00")).unwrap();
    assert_eq!(server.hits.load(Ordering::SeqCst), after_first * 3);
}

#[test]
fn host_gate_spaces_requests_to_one_host() {
    let gate = HostGate {
        // Long enough that a slow runner does not look like a second pause (macOS).
        delay: Duration::from_millis(500),
        next: Mutex::new(HashMap::new()),
    };
    let start = Instant::now();
    gate.wait("a.example");
    gate.wait("a.example");
    gate.wait("b.example");
    assert!(start.elapsed() >= gate.delay && start.elapsed() < gate.delay * 2);
}

#[test]
fn helpers() {
    assert_eq!(
        host_of("https://User@Example.com:8080/a?b").as_deref(),
        Some("example.com:8080")
    );
    assert_eq!(host_of("ftp://x"), None);
    assert_eq!(
        percent_encode("https://a.b/c d"),
        "https%3A%2F%2Fa.b%2Fc%20d"
    );
}
