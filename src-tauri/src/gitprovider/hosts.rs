//! The hosts that may receive a token, and the checks that decide it. They are a value: a command
//! takes a copy from [`ConfiguredHosts`] and hands it down, so an operation keeps the hosts it
//! started with. No check reads global state. [`Hosts::default`] is github.com only; code without
//! a running app uses that.

use std::sync::{PoisonError, RwLock};

use super::{GITHUB_CLIENT_ID, GITHUB_HOST};
use crate::credentials::{self, TokenStore, PLATFORM_STORE};

/// A host name as typed: letters, digits, `.`, `-`, optional `:port`. No scheme, path or user.
pub fn clean_host(host: &str) -> Option<String> {
    let host = host.trim().to_ascii_lowercase();
    let (name, port) = match host.split_once(':') {
        Some((n, p)) => (n, Some(p)),
        None => (host.as_str(), None),
    };
    let name_ok = !name.is_empty()
        && !name.starts_with(['.', '-'])
        && name
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-'));
    let port_ok = port.is_none_or(|p| !p.is_empty() && p.chars().all(|c| c.is_ascii_digit()));
    (name_ok && port_ok).then_some(host)
}

/// `github.com` and the configured hosts, with the OAuth client id of the Enterprise host.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Hosts {
    /// The hosts besides `github.com`, lower-case.
    extra: Vec<String>,
    /// Empty when none is set.
    client_id: String,
}

impl Hosts {
    /// `github.com` and `extra`, whose invalid entries are dropped.
    pub fn new(extra: &[String], client_id: &str) -> Self {
        Self {
            extra: extra
                .iter()
                .filter_map(|h| clean_host(h))
                .filter(|h| h != GITHUB_HOST)
                .collect(),
            client_id: client_id.trim().to_owned(),
        }
    }

    /// The OAuth client id to sign in to `host` with; `None` for an Enterprise host without one.
    pub fn client_id_for(&self, host: &str) -> Option<String> {
        if host == GITHUB_HOST {
            return Some(GITHUB_CLIENT_ID.to_owned());
        }
        (!self.client_id.is_empty()).then(|| self.client_id.clone())
    }

    /// True when `host` is github.com or a configured host.
    pub fn allows(&self, host: &str) -> bool {
        host == GITHUB_HOST || self.extra.iter().any(|h| h == host)
    }

    /// True for a plain `https://<allowed host>/...` URL without user info, whitespace or control
    /// characters. Only such URLs may ever receive a token.
    pub fn is_allowed_https(&self, url: &str) -> bool {
        let Some(host) = credentials::host_of(url) else {
            return false;
        };
        let rest = &url["https://".len()..];
        let path = &rest[rest.find(['/', '?', '#']).unwrap_or(rest.len())..];
        self.allows(&host)
            && path.len() > 1
            && !url.contains('@')
            && !url.chars().any(|c| c.is_whitespace() || c.is_control())
    }

    /// The tokens of the keychain, for these hosts.
    pub fn platform_tokens(&self) -> Tokens<'_> {
        Tokens {
            hosts: self,
            store: &PLATFORM_STORE,
        }
    }
}

/// What an operation that may send a token gets: the store, and the hosts a token may go to.
#[derive(Clone, Copy)]
pub struct Tokens<'a> {
    pub hosts: &'a Hosts,
    pub store: &'a dyn TokenStore,
}

/// The hosts the user configured, in the state of the app. Before `git_set_hosts` it is the
/// default.
#[derive(Default)]
pub struct ConfiguredHosts(RwLock<Hosts>);

impl ConfiguredHosts {
    /// A copy for one operation; a later [`Self::set`] does not change it.
    pub fn current(&self) -> Hosts {
        self.0
            .read()
            .unwrap_or_else(PoisonError::into_inner)
            .clone()
    }

    /// Takes effect for the next operation.
    pub fn set(&self, hosts: Hosts) {
        *self.0.write().unwrap_or_else(PoisonError::into_inner) = hosts;
    }
}

#[cfg(test)]
impl Tokens<'static> {
    /// github.com only, and no token is stored.
    pub fn none() -> Self {
        struct Empty;
        impl TokenStore for Empty {
            fn get(&self, _: &str) -> Result<Option<String>, String> {
                Ok(None)
            }
            fn set(&self, _: &str, _: &str) -> Result<(), String> {
                Err("this store keeps nothing".into())
            }
            fn delete(&self, _: &str) -> Result<(), String> {
                Ok(())
            }
        }
        static GITHUB_ONLY: Hosts = Hosts {
            extra: Vec::new(),
            client_id: String::new(),
        };
        Self {
            hosts: &GITHUB_ONLY,
            store: &Empty,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn enterprise(client_id: &str) -> Hosts {
        Hosts::new(&["GHE.example.com".into()], client_id)
    }

    #[test]
    fn the_allow_list_decides_which_urls_get_a_token() {
        let hosts = Hosts::new(
            &[
                "ghe.example.com".into(),
                "bad host".into(),
                "github.com".into(),
            ],
            "",
        );
        for url in [
            "https://github.com/a/b.git",
            "https://ghe.example.com/a/b.git",
        ] {
            assert!(hosts.is_allowed_https(url), "{url}");
        }
        for url in [
            "https://ghe.example.com:8443/a",
            "https://evil.example.com/a/b.git",
            "https://ghe.example.com.evil.com/a",
            "https://ghe.example.com@evil.com/a",
            "https://user:pw@ghe.example.com/a",
            "http://ghe.example.com/a",
            "https://github.com/",
            "https://github.com/a b",
        ] {
            assert!(!hosts.is_allowed_https(url), "{url}");
        }
    }

    #[test]
    fn the_default_is_github_com_only() {
        let hosts = Hosts::default();
        assert!(hosts.is_allowed_https("https://github.com/GravionLabs/nixe.git"));
        for url in [
            "https://ghe.example.com/a/b.git",
            "https://user:PAT@github.com/a/b.git",
            "https://github.com@evil.example/a/b",
            "https://github.com/",
            "https://github.com.evil.example/a/b",
            "http://github.com/a/b",
            "file:///tmp/repo",
            "ssh://git@github.com/a/b.git",
            "https://github.com/a/b\n.git",
            "",
        ] {
            assert!(!hosts.is_allowed_https(url), "{url}");
        }
    }

    #[test]
    fn an_enterprise_host_has_its_own_client_id() {
        let without = enterprise(" ");
        assert_eq!(
            without.client_id_for("github.com").as_deref(),
            Some("Ov23liTMtxWnxRevPpIj")
        );
        assert_eq!(without.client_id_for("ghe.example.com"), None);
        let with = enterprise(" ghe-client-t354 ");
        assert_eq!(
            with.client_id_for("github.com").as_deref(),
            Some("Ov23liTMtxWnxRevPpIj")
        );
        assert_eq!(
            with.client_id_for("ghe.example.com").as_deref(),
            Some("ghe-client-t354")
        );
    }

    #[test]
    fn a_change_reaches_the_next_operation_and_not_the_running_one() {
        let url = "https://ghe.example.com/a/b.git";
        let configured = ConfiguredHosts::default();
        let before = configured.current();
        configured.set(enterprise(""));
        let running = configured.current();
        assert!(!before.is_allowed_https(url));
        assert!(running.is_allowed_https(url));
        configured.set(Hosts::new(&[], ""));
        assert!(running.is_allowed_https(url));
        assert!(!configured.current().is_allowed_https(url));
    }

    #[test]
    fn hosts_are_cleaned() {
        assert_eq!(
            clean_host(" GHE.Example.com ").as_deref(),
            Some("ghe.example.com")
        );
        assert_eq!(
            clean_host("ghe.example.com:8443").as_deref(),
            Some("ghe.example.com:8443")
        );
        for bad in [
            "",
            "https://x.com",
            "x.com/a",
            "a@x.com",
            "x.com:",
            "-x.com",
            "x y",
        ] {
            assert_eq!(clean_host(bad), None, "{bad}");
        }
    }
}
