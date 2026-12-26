//! The proxy of Git over HTTPS (#1981). libgit2 finds it by itself (`options`, on every fetch,
//! push and clone), but does not say which one it used, so `detect` follows the same rules to
//! name it in an error and to hand it to the HTTP client (`ureq`), which reads no Git
//! configuration. See `docs/vault-git.md`, "A proxy".

use std::time::Duration;

use git2::{Config, ProxyOptions, Repository};
use ureq::config::ConfigBuilder;
use ureq::typestate::AgentScope;

/// The start of the error of a proxy that failed: `proxy-failed:<proxy>: <message>`.
pub const PROXY_FAILED: &str = "proxy-failed:";

/// The starts of the messages of libgit2 that are about the proxy when one is in use: every
/// connection then goes to it. The last two are WinHTTP's: a connection it could not open and a
/// proxy that asks for a login.
const FAILURES: [&str; 5] = [
    "proxy ",
    "failed to connect to ",
    "failed to resolve address",
    "failed to send request",
    "request failed with status code: 407",
];

/// The starts of the messages of WinHTTP that are the proxy's or the server's: it reports a tunnel
/// the proxy refused like an answer of the server, so `refuses_tunnel` tells them apart.
const AMBIGUOUS: [&str; 2] = [
    "request failed with status code: ",
    "failed to parse supported auth schemes",
];

/// The proxy options of every remote operation: the Git configuration, then the environment.
pub fn options<'a>() -> ProxyOptions<'a> {
    let mut options = ProxyOptions::new();
    options.auto();
    options
}

/// How a request reaches its server.
#[derive(Debug, PartialEq, Eq)]
pub enum Route {
    /// Through this proxy.
    Proxy(String),
    /// Directly, on purpose: an empty value or `no_proxy`.
    Direct,
    /// Git names no proxy.
    Environment,
}

impl Route {
    pub fn proxy(&self) -> Option<&str> {
        match self {
            Self::Proxy(proxy) => Some(proxy),
            _ => None,
        }
    }
}

/// The route libgit2 takes to `url` in `repo` (`None`: a clone, the global configuration) and its
/// remote `remote`. The order is libgit2's `git_remote__http_proxy`:
/// `remote.<name>.proxy`, `http.<url>.proxy` from the whole URL up to its host, `http.proxy`, then
/// `https_proxy` (or in capitals) unless `no_proxy` names the host. An empty value ends the search
/// with a direct connection. Only for `https`: libgit2 connects a plain `http` URL directly (except with
/// WinHTTP), and the app takes no such remote from the user.
pub fn detect(repo: Option<&Repository>, remote: Option<&str>, url: &str) -> Route {
    let Some(target) = Target::of(url) else {
        return Route::Environment;
    };
    let config = match repo {
        Some(repo) => repo.config(),
        None => Config::open_default(),
    };
    let configured = config
        .and_then(|mut config| config.snapshot())
        .ok()
        .and_then(|config| {
            target
                .config_keys(remote)
                .iter()
                .find_map(|key| config.get_string(key).ok())
        });
    match configured.or_else(|| target.environment(|name| std::env::var(name).ok())) {
        None => Route::Environment,
        Some(proxy) if proxy.is_empty() => Route::Direct,
        Some(proxy) => Route::Proxy(proxy),
    }
}

/// An HTTPS URL in the parts the lookup needs.
struct Target<'a> {
    authority: &'a str,
    host: &'a str,
    port: &'a str,
    path: &'a str,
}

impl<'a> Target<'a> {
    fn of(url: &'a str) -> Option<Self> {
        let rest = url.strip_prefix("https://")?;
        let (authority, path) = rest.split_at(rest.find('/').unwrap_or(rest.len()));
        // The keys of the configuration keep a login, the host that `no_proxy` names has none.
        let server = authority.rsplit_once('@').map_or(authority, |(_, s)| s);
        let (host, port) = match server.rsplit_once(':') {
            Some((host, port)) if !port.contains(']') => (host, port),
            _ => (server, "443"),
        };
        Some(Self {
            authority,
            host: host.trim_start_matches('[').trim_end_matches(']'),
            port,
            path: if path.is_empty() { "/" } else { path },
        })
    }

    fn config_keys(&self, remote: Option<&str>) -> Vec<String> {
        let mut keys = Vec::new();
        if let Some(remote) = remote.filter(|name| !name.is_empty()) {
            keys.push(format!("remote.{remote}.proxy"));
        }
        let mut path = self.path;
        loop {
            keys.push(format!("http.https://{}{path}.proxy", self.authority));
            if path.is_empty() {
                break;
            }
            // As libgit2: a trailing slash goes, else the last segment.
            path = match path.strip_suffix('/') {
                Some(shorter) => shorter,
                None => &path[..path.rfind('/').map_or(0, |i| i + 1)],
            };
        }
        keys.push("http.proxy".into());
        keys
    }

    /// The proxy of the environment; empty when `no_proxy` names the host.
    fn environment(&self, var: impl Fn(&str) -> Option<String>) -> Option<String> {
        let proxy = var("https_proxy").or_else(|| var("HTTPS_PROXY"))?;
        let bypass = var("no_proxy").or_else(|| var("NO_PROXY"));
        let bypassed = bypass.is_some_and(|list| list.split(',').any(|p| self.matches(p)));
        Some(if bypassed { String::new() } else { proxy })
    }

    /// One entry of `no_proxy`: `*`, a host, `.domain` or `*.domain`, each with an optional port.
    fn matches(&self, pattern: &str) -> bool {
        if pattern == "*" {
            return true;
        }
        let suffix = pattern
            .strip_prefix("*.")
            .or_else(|| pattern.strip_prefix('.'));
        let rest = suffix.unwrap_or(pattern);
        let (domain, port) = rest.split_once(':').unwrap_or((rest, ""));
        if !port.is_empty() && port != self.port {
            return false;
        }
        self.host == domain
            || (suffix.is_some()
                && self
                    .host
                    .strip_suffix(domain)
                    .is_some_and(|before| before.ends_with('.')))
    }
}

/// `proxy` as it may be shown and logged: without a login, a path or a query.
pub fn shown(proxy: &str) -> String {
    let (scheme, rest) = proxy.split_once("://").unwrap_or(("http", proxy));
    // The login first: a password may hold a `/`.
    let rest = rest.rsplit_once('@').map_or(rest, |(_, host)| host);
    let host = rest.split(['/', '?', '#']).next().unwrap_or_default();
    format!("{scheme}://{host}")
}

/// The error of a proxy that failed; `detail` is the message of the library.
pub fn failed(proxy: &str, detail: &str) -> String {
    format!("{PROXY_FAILED}{}: {detail}", shown(proxy))
}

/// The error of a remote operation on `url`: one of the proxy it went through names that proxy
/// (`PROXY_FAILED`), any other stays. The login of a proxy URL is in neither.
pub fn explain(
    error: git2::Error,
    repo: Option<&Repository>,
    remote: Option<&str>,
    url: &str,
) -> git2::Error {
    let Route::Proxy(proxy) = detect(repo, remote, url) else {
        return error;
    };
    let message = error.message().replace(&proxy, &shown(&proxy));
    let starts = |with: &[&str]| with.iter().any(|start| message.starts_with(start));
    if starts(&FAILURES) || (starts(&AMBIGUOUS) && refuses_tunnel(&proxy, url)) {
        git2::Error::from_str(&failed(&proxy, &message))
    } else if message != error.message() {
        git2::Error::new(error.code(), error.class(), message)
    } else {
        error
    }
}

/// Whether `proxy` refuses a tunnel to the host of `url`: asks it for one, without the login and
/// the path of `url`.
fn refuses_tunnel(proxy: &str, url: &str) -> bool {
    let (Some(target), Ok(proxy)) = (Target::of(url), ureq::Proxy::new(proxy)) else {
        return false;
    };
    let server = target.authority.rsplit('@').next().unwrap_or_default();
    let agent: ureq::Agent = ureq::Agent::config_builder()
        .proxy(Some(proxy))
        .max_redirects(0)
        .timeout_global(Some(Duration::from_secs(10)))
        .build()
        .into();
    let asked = agent.head(format!("https://{server}/")).call();
    matches!(asked, Err(ureq::Error::ConnectProxyFailed(_)))
}

/// `explain` for a fetch from or a push to `url` of `remote`.
pub fn explain_remote(
    error: git2::Error,
    repo: &Repository,
    remote: &git2::Remote<'_>,
    url: Option<&str>,
) -> git2::Error {
    let name = remote.name().ok().flatten();
    explain(error, Some(repo), name, url.unwrap_or_default())
}

/// The HTTP client of `config` on the route of Git (`detect`). Where Git names no proxy, or one
/// that `ureq` cannot read, it keeps what `ureq` reads from the environment itself (`ALL_PROXY`
/// too).
pub fn agent(mut config: ConfigBuilder<AgentScope>, route: &Route) -> ureq::Agent {
    match route {
        Route::Proxy(proxy) => {
            if let Ok(proxy) = ureq::Proxy::new(proxy) {
                config = config.proxy(Some(proxy));
            }
        }
        Route::Direct => config = config.proxy(None),
        Route::Environment => {}
    }
    config.build().into()
}

/// The text of a failed request of `agent`: `proxy-failed` when it ended at the proxy, to which
/// every connection goes, else `network`.
pub fn request_failed(proxy: Option<&str>, error: &ureq::Error) -> String {
    use ureq::Error;
    let at_proxy = match error {
        Error::ConnectProxyFailed(_) | Error::ConnectionFailed | Error::HostNotFound => true,
        Error::Io(e) => e.kind() == std::io::ErrorKind::ConnectionRefused,
        _ => false,
    };
    match proxy {
        Some(proxy) if at_proxy => failed(proxy, &error.to_string()),
        _ => format!("network: {error}"),
    }
}

#[cfg(test)]
mod tests;
