//! The proxy of Git over HTTPS (#1981). libgit2 finds it by itself (`options`, on every fetch,
//! push and clone), but does not say which one it used, so `detect` follows the same rules to
//! name it in an error and to hand it to the HTTP client (`ureq`), which reads no Git
//! configuration. See `docs/vault-git.md`, "A proxy".

use git2::{Config, ProxyOptions, Repository};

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

/// The proxy options of every remote operation: the Git configuration, then the environment.
pub fn options<'a>() -> ProxyOptions<'a> {
    let mut options = ProxyOptions::new();
    options.auto();
    options
}

/// The proxy libgit2 uses for `url` in `repo` (`None`: a clone, the global configuration) and its
/// remote `remote`; `None` when it uses none. The order is libgit2's `git_remote__http_proxy`:
/// `remote.<name>.proxy`, `http.<url>.proxy` from the whole URL up to its host, `http.proxy`, then
/// `https_proxy` (or in capitals) unless `no_proxy` names the host. An empty value ends the search
/// without a proxy. Only for `https`: libgit2 connects a plain `http` URL directly (except with
/// WinHTTP), and the app takes no such remote from the user.
pub fn detect(repo: Option<&Repository>, remote: Option<&str>, url: &str) -> Option<String> {
    let target = Target::of(url)?;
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
    configured
        .or_else(|| target.from_env(|name| std::env::var(name).ok()))
        .filter(|proxy| !proxy.is_empty())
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
        let (host, port) = match authority.rsplit_once(':') {
            Some((host, port)) if !port.contains(']') => (host, port),
            _ => (authority, "443"),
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

    fn from_env(&self, var: impl Fn(&str) -> Option<String>) -> Option<String> {
        let proxy = var("https_proxy").or_else(|| var("HTTPS_PROXY"))?;
        let bypass = var("no_proxy").or_else(|| var("NO_PROXY"));
        let bypassed = bypass.is_some_and(|list| list.split(',').any(|p| self.matches(p)));
        (!bypassed).then_some(proxy)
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
    let Some(proxy) = detect(repo, remote, url) else {
        return error;
    };
    let message = error.message().replace(&proxy, &shown(&proxy));
    if FAILURES.iter().any(|start| message.starts_with(start)) {
        git2::Error::from_str(&failed(&proxy, &message))
    } else if message != error.message() {
        git2::Error::new(error.code(), error.class(), message)
    } else {
        error
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_dir::TestDir;

    fn from_env(url: &str, vars: &[(&str, &str)]) -> Option<String> {
        Target::of(url).unwrap().from_env(|name| {
            vars.iter()
                .find(|(n, _)| *n == name)
                .map(|(_, value)| (*value).to_owned())
        })
    }

    #[test]
    fn the_environment_variable_is_the_one_of_https() {
        let vars = [("HTTPS_PROXY", "s:1"), ("http_proxy", "p:2")];
        assert_eq!(from_env("https://github.com/a/b", &vars).unwrap(), "s:1");
        let vars = [("https_proxy", "l:1"), ("HTTPS_PROXY", "s:1")];
        assert_eq!(from_env("https://github.com/a/b", &vars).unwrap(), "l:1");
        assert_eq!(from_env("https://github.com", &[]), None);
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
            let vars = [("https_proxy", "p:1"), ("no_proxy", list)];
            let found = from_env("https://github.com/a/b.git", &vars);
            assert_eq!(found.is_none(), bypassed, "{list}");
        }
    }

    #[test]
    fn the_git_configuration_is_read_from_the_most_specific_key() {
        let dir = TestDir::new("nixe-gitproxy-");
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
                detect(Some(&repo), Some("origin"), url).as_deref(),
                Some(proxy),
                "{key}"
            );
        }
        config.set_str("remote.origin.proxy", "").unwrap();
        assert_eq!(detect(Some(&repo), Some("origin"), url), None);
        assert_eq!(detect(Some(&repo), None, "/a/local/path"), None);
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
}
