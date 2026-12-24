//! The opt-in dead link check (`nixe check --links`, the "Check links" button of the health
//! view): requests the `url` of every `type: link` note and reports the dead ones with the
//! closest Wayback Machine snapshot. Results are cached in the app data directory, never in the
//! vault; a link checked within [`CACHE_DAYS`] is not requested again unless forced.
//!
//! Dead means: HTTP 404 or 410, a DNS failure, or [`ATTEMPTS`] timeouts in a row. Every other
//! answer (also 5xx, a refused connection, a TLS error) is not dead: it may be a passing outage.
//!
//! Being offline is no verdict: when lookups fail or time out and the run reaches no host at all,
//! [`check`] fails with [`OFFLINE`] and writes nothing. A temporary resolver failure is never
//! cached.

use std::collections::{HashMap, VecDeque};
use std::net::IpAddr;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use chrono::{DateTime, Duration as Days, FixedOffset};
use serde::{Deserialize, Serialize};

use crate::index::vault_hash;

/// Requests in flight at the same time.
pub const MAX_CONCURRENCY: usize = 4;
/// Minimum pause between two requests to the same host.
pub const HOST_DELAY: Duration = Duration::from_millis(1000);
/// Time limit of one request.
pub const REQUEST_TIMEOUT: Duration = Duration::from_secs(10);
/// A link whose requests all time out this many times is dead.
pub const ATTEMPTS: usize = 3;
/// A cached result younger than this is used instead of a new request.
pub const CACHE_DAYS: i64 = 7;
/// The Wayback Machine availability API; the URL to look up is appended, percent-encoded.
pub const WAYBACK_API: &str = "https://archive.org/wayback/available?url=";

/// The error of a run without a network. The `network:` prefix gives the app its code.
pub const OFFLINE: &str =
    "network: no network connection, the links were not checked (no host could be reached)";

/// What one request found out.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Probe {
    Status(u16),
    /// The host name does not resolve.
    NoHost,
    /// The resolver could not answer for now: no verdict.
    Unresolved,
    Timeout,
    /// Any other failure (refused connection, TLS error, bad URL).
    Failed,
}

/// The tunable parts of a run; [`Settings::default`] holds the constants.
#[derive(Debug, Clone)]
pub struct Settings {
    pub concurrency: usize,
    pub host_delay: Duration,
    pub timeout: Duration,
    pub wayback_api: String,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            concurrency: MAX_CONCURRENCY,
            host_delay: HOST_DELAY,
            timeout: REQUEST_TIMEOUT,
            wayback_api: WAYBACK_API.to_string(),
        }
    }
}

/// A `type: link` note and the address it saves.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LinkNote {
    pub path: String,
    pub url: String,
}

/// The verdict for one URL, as cached.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Verdict {
    /// RFC 3339 time of the check.
    pub checked: String,
    pub dead: bool,
    /// Why it is dead (`404`, `410`, `dns`, `timeout`); empty when alive.
    #[serde(default)]
    pub reason: String,
    /// The closest Wayback Machine snapshot of a dead link, when there is one.
    #[serde(default)]
    pub snapshot: Option<String>,
}

/// A dead link note.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DeadLink {
    pub source: String,
    pub url: String,
    pub reason: String,
    pub snapshot: Option<String>,
    pub checked: String,
}

#[derive(Debug, Default, Serialize, Deserialize)]
struct Cache {
    #[serde(default)]
    urls: HashMap<String, Verdict>,
}

/// `<app-data>/link-check/<vault-hash>.json` for the vault at `root`.
pub fn cache_path(app_data: &Path, root: &Path) -> PathBuf {
    app_data
        .join("link-check")
        .join(format!("{}.json", vault_hash(root)))
}

fn load_cache(path: &Path) -> Cache {
    std::fs::read_to_string(path)
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default()
}

fn save_cache(path: &Path, cache: &Cache) -> Result<(), String> {
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    let text = serde_json::to_string(cache).map_err(|e| e.to_string())?;
    std::fs::write(path, text).map_err(|e| e.to_string())
}

fn is_fresh(v: &Verdict, now: DateTime<FixedOffset>) -> bool {
    DateTime::parse_from_rfc3339(&v.checked)
        .is_ok_and(|at| now.signed_duration_since(at) < Days::days(CACHE_DAYS))
}

/// The host of an `http(s)` URL, lower case; `None` for anything else.
fn host_of(url: &str) -> Option<String> {
    let rest = url
        .strip_prefix("http://")
        .or_else(|| url.strip_prefix("https://"))?;
    let authority = rest.split(['/', '?', '#']).next()?;
    let host = authority.rsplit('@').next()?;
    (!host.is_empty()).then(|| host.to_lowercase())
}

fn percent_encode(s: &str) -> String {
    let mut out = String::new();
    for b in s.bytes() {
        if b.is_ascii_alphanumeric() || b"-_.~".contains(&b) {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}

#[cfg(desktop)]
fn agent(timeout: Duration) -> ureq::Agent {
    ureq::Agent::config_builder()
        .timeout_global(Some(timeout))
        .http_status_as_error(false)
        .build()
        .into()
}

/// One request. `get` picks GET over HEAD.
#[cfg(desktop)]
fn probe(url: &str, get: bool, timeout: Duration) -> Probe {
    let agent = agent(timeout);
    let result = if get {
        agent.get(url).call()
    } else {
        agent.head(url).call()
    };
    match result {
        Ok(r) => Probe::Status(r.status().as_u16()),
        Err(ureq::Error::HostNotFound) => Probe::NoHost,
        Err(ureq::Error::Timeout(_)) => Probe::Timeout,
        // Before `is_dns_failure`: Linux puts both phrases into one message.
        Err(ureq::Error::Io(e)) if is_temporary_dns_failure(&e, cfg!(windows)) => Probe::Unresolved,
        Err(ureq::Error::Io(e)) if is_dns_failure(&e.to_string()) => Probe::NoHost,
        Err(_) => Probe::Failed,
    }
}

/// The resolver reports a missing host as an I/O error whose text differs per platform.
#[cfg(desktop)]
fn is_dns_failure(message: &str) -> bool {
    let message = message.to_lowercase();
    [
        "failed to lookup address",
        "name or service not known",
        "nodename nor servname",
        "no address associated",
        "no such host",
    ]
    .iter()
    .any(|m| message.contains(m))
}

/// The resolver gave up for now: `EAI_AGAIN` (the offline answer on Linux), or `WSATRY_AGAIN` on
/// Windows, where the message follows the system language and only the code tells.
#[cfg(desktop)]
fn is_temporary_dns_failure(error: &std::io::Error, windows: bool) -> bool {
    const WSATRY_AGAIN: i32 = 11002;
    (windows && error.raw_os_error() == Some(WSATRY_AGAIN))
        || error
            .to_string()
            .to_lowercase()
            .contains("temporary failure in name resolution")
}

#[cfg(not(desktop))]
fn probe(_url: &str, _get: bool, _timeout: Duration) -> Probe {
    Probe::Failed
}

#[cfg(desktop)]
fn fetch_text(url: &str, timeout: Duration) -> Option<String> {
    let mut response = agent(timeout).get(url).call().ok()?;
    if !response.status().is_success() {
        return None;
    }
    response.body_mut().read_to_string().ok()
}

#[cfg(not(desktop))]
fn fetch_text(_url: &str, _timeout: Duration) -> Option<String> {
    None
}

/// One request, injected so that tests need no resolver.
type Prober<'a> = &'a (dyn Fn(&str, bool, Duration) -> Probe + Sync);

/// The request, repeated up to [`ATTEMPTS`] times while it times out.
fn probe_retry(url: &str, get: bool, timeout: Duration, probe: Prober) -> Probe {
    let mut last = Probe::Timeout;
    for _ in 0..ATTEMPTS {
        last = probe(url, get, timeout);
        if last != Probe::Timeout {
            break;
        }
    }
    last
}

/// HEAD, then GET when the server refuses HEAD (405, 403).
fn request(url: &str, timeout: Duration, probe: Prober) -> Probe {
    let result = probe_retry(url, false, timeout, probe);
    if matches!(result, Probe::Status(405 | 403)) {
        probe_retry(url, true, timeout, probe)
    } else {
        result
    }
}

/// `Some(reason)` when dead.
fn dead_reason(result: &Probe) -> Option<&'static str> {
    match result {
        Probe::Status(404) => Some("404"),
        Probe::Status(410) => Some("410"),
        Probe::NoHost => Some("dns"),
        Probe::Timeout => Some("timeout"),
        _ => None,
    }
}

/// Whether an answer of `host` (as [`host_of`] gives it) shows that there is a network: an IP
/// address and `localhost` also answer without one.
fn needs_network(host: &str) -> bool {
    let name = match host.rsplit_once(':') {
        Some((name, port)) if port.bytes().all(|b| b.is_ascii_digit()) => name,
        _ => host,
    };
    let name = name.trim_start_matches('[').trim_end_matches(']');
    name != "localhost" && name.parse::<IpAddr>().is_err()
}

/// The closest snapshot the Wayback availability API knows for `url`; `None` when the API did
/// not answer.
fn snapshot(url: &str, s: &Settings) -> Option<Option<String>> {
    let body = fetch_text(
        &format!("{}{}", s.wayback_api, percent_encode(url)),
        s.timeout,
    )?;
    Some(closest_snapshot(&body))
}

fn closest_snapshot(body: &str) -> Option<String> {
    let json: serde_json::Value = serde_json::from_str(body).ok()?;
    let closest = json.get("archived_snapshots")?.get("closest")?;
    if closest.get("available")?.as_bool()? {
        closest.get("url")?.as_str().map(str::to_string)
    } else {
        None
    }
}

/// Waits so that requests to one host are at least `delay` apart.
struct HostGate {
    delay: Duration,
    next: Mutex<HashMap<String, Instant>>,
}

impl HostGate {
    fn wait(&self, host: &str) {
        let at = {
            let mut next = self.next.lock().unwrap();
            let now = Instant::now();
            let at = next.get(host).copied().unwrap_or(now).max(now);
            next.insert(host.to_string(), at + self.delay);
            at
        };
        if let Some(pause) = at.checked_duration_since(Instant::now()) {
            std::thread::sleep(pause);
        }
    }
}

/// Checks `urls` (each once) with at most `s.concurrency` requests at a time. A URL without a
/// verdict is left out. Fails with [`OFFLINE`] when a lookup failed or timed out and no host was
/// reached.
fn check_urls(
    urls: Vec<String>,
    s: &Settings,
    now: DateTime<FixedOffset>,
    probe: Prober,
) -> Result<Vec<(String, Verdict)>, String> {
    let gate = HostGate {
        delay: s.host_delay,
        next: Mutex::new(HashMap::new()),
    };
    let queue = Mutex::new(VecDeque::from(urls));
    let done = Mutex::new(Vec::new());
    let reached = AtomicBool::new(false);
    let lookup_failed = AtomicBool::new(false);
    std::thread::scope(|scope| {
        for _ in 0..s.concurrency.max(1) {
            scope.spawn(|| loop {
                let Some(url) = queue.lock().unwrap().pop_front() else {
                    break;
                };
                let reason = match host_of(&url) {
                    Some(host) => {
                        gate.wait(&host);
                        let result = request(&url, s.timeout, probe);
                        match result {
                            Probe::Status(_) if needs_network(&host) => {
                                reached.store(true, Ordering::Relaxed);
                            }
                            Probe::NoHost => lookup_failed.store(true, Ordering::Relaxed),
                            // A lookup that hangs ends as a timeout, not as a failed lookup.
                            Probe::Timeout if needs_network(&host) => {
                                lookup_failed.store(true, Ordering::Relaxed);
                            }
                            Probe::Unresolved => {
                                lookup_failed.store(true, Ordering::Relaxed);
                                continue;
                            }
                            _ => {}
                        }
                        dead_reason(&result)
                    }
                    // Not an http(s) address: nothing to request.
                    None => None,
                };
                let found = reason.and_then(|_| snapshot(&url, s));
                // The lookup of a snapshot is a request of this run too.
                if found.is_some() {
                    reached.store(true, Ordering::Relaxed);
                }
                done.lock().unwrap().push((
                    url,
                    Verdict {
                        checked: now.to_rfc3339(),
                        dead: reason.is_some(),
                        reason: reason.unwrap_or_default().to_string(),
                        snapshot: found.flatten(),
                    },
                ));
            });
        }
    });
    if lookup_failed.into_inner() && !reached.into_inner() {
        return Err(OFFLINE.to_string());
    }
    Ok(done.into_inner().unwrap())
}

/// The dead links among `notes`. A URL checked within [`CACHE_DAYS`] comes from the cache at
/// `cache` unless `force`; the others are requested and the cache is written again. The result
/// is sorted by note path. Without a network it fails with [`OFFLINE`] and the cache stays.
pub fn check(
    notes: &[LinkNote],
    cache: &Path,
    force: bool,
    s: &Settings,
    now: DateTime<FixedOffset>,
) -> Result<Vec<DeadLink>, String> {
    check_with(notes, cache, force, s, now, &probe)
}

fn check_with(
    notes: &[LinkNote],
    cache: &Path,
    force: bool,
    s: &Settings,
    now: DateTime<FixedOffset>,
    probe: Prober,
) -> Result<Vec<DeadLink>, String> {
    let mut stored = load_cache(cache);
    let mut todo: Vec<String> = Vec::new();
    for note in notes {
        let fresh = !force && stored.urls.get(&note.url).is_some_and(|v| is_fresh(v, now));
        if !fresh && !todo.contains(&note.url) {
            todo.push(note.url.clone());
        }
    }
    if !todo.is_empty() {
        for (url, verdict) in check_urls(todo, s, now, probe)? {
            stored.urls.insert(url, verdict);
        }
        save_cache(cache, &stored)?;
    }
    let mut dead: Vec<DeadLink> = notes
        .iter()
        .filter_map(|n| {
            let v = stored.urls.get(&n.url).filter(|v| v.dead)?;
            Some(DeadLink {
                source: n.path.clone(),
                url: n.url.clone(),
                reason: v.reason.clone(),
                snapshot: v.snapshot.clone(),
                checked: v.checked.clone(),
            })
        })
        .collect();
    dead.sort_by(|a, b| a.source.cmp(&b.source));
    Ok(dead)
}

#[cfg(test)]
mod tests;
