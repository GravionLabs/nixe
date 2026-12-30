//! The token of a remote operation (#74): libgit2 asks for it per request, only an allowed host
//! gets it, and a token the server rejects is deleted (#1492).

use std::cell::Cell;

use super::err;
use crate::command_error::{CommandError, ErrorCode};
use crate::credentials;
use crate::gitprovider::{Hosts, Tokens};
use git2::{Cred, RemoteCallbacks};

/// The token of one remote operation, the hosts it may go to and whether the server rejected it.
pub struct Auth {
    pub(super) token: String,
    hosts: Hosts,
    pub(super) rejected: Cell<bool>,
}

impl Auth {
    pub fn new(token: String, hosts: Hosts) -> Self {
        Self {
            token,
            hosts,
            rejected: Cell::new(false),
        }
    }

    pub fn rejected(&self) -> bool {
        self.rejected.get()
    }

    /// The token for a request to `url`; refused for a host that is not allowed.
    pub(super) fn credential(&self, url: &str) -> Result<Cred, git2::Error> {
        if !self.hosts.is_allowed_https(url) {
            return Err(git2::Error::from_str(
                "refusing to send credentials to a host that is not configured",
            ));
        }
        // GitHub accepts a personal access token as the password of any user name.
        Cred::userpass_plaintext("x-access-token", &self.token)
    }
}

pub fn callbacks(auth: Option<&Auth>) -> RemoteCallbacks<'_> {
    let mut cb = RemoteCallbacks::new();
    if let Some(auth) = auth {
        let mut offered = false;
        cb.credentials(move |url, _, _| {
            let credential = auth.credential(url)?;
            // libgit2 asks again after a rejected credential: fail instead of looping.
            if offered {
                auth.rejected.set(true);
                return Err(git2::Error::from_str("authentication failed"));
            }
            offered = true;
            Ok(credential)
        });
    }
    cb
}

/// Runs a remote operation with the token stored for the host of `url`.
///
/// An allowed url (`Hosts::is_allowed_https`) without a stored token gives `auth-required:<host>`
/// without touching the network; a token the server rejects gives `auth-failed:<host>`. The
/// frontend asks for a (new) token on both. The operation of any other url (a local path, a host
/// that is not allowed) runs without a token.
pub fn with_auth<T>(
    url: &str,
    tokens: Tokens<'_>,
    op: impl FnOnce(Option<&Auth>) -> Result<T, git2::Error>,
) -> Result<T, CommandError> {
    let host = match credentials::host_of(url) {
        Some(host) if tokens.hosts.is_allowed_https(url) => host,
        _ => return op(None).map_err(err),
    };
    // The error of the keychain is foreign text.
    let token = tokens
        .store
        .get(&host)
        .map_err(|e| CommandError::classify(&e))?;
    let Some(token) = token else {
        return Err(auth_error(
            ErrorCode::AuthRequired,
            credentials::AUTH_REQUIRED,
            &host,
        ));
    };
    let auth = Auth::new(token, tokens.hosts.clone());
    match op(Some(&auth)) {
        Ok(value) => Ok(value),
        Err(_) if auth.rejected() => {
            forget_rejected(tokens, &host);
            Err(auth_error(
                ErrorCode::AuthFailed,
                credentials::AUTH_FAILED,
                &host,
            ))
        }
        Err(e) => Err(err(e)),
    }
}

/// The server answered the stored token with 401 (libgit2 asked for credentials again). The
/// token is deleted, so the next operation asks for a sign-in instead of failing the same way
/// (#1492); on iOS the delete takes the item of every access group.
fn forget_rejected(tokens: Tokens<'_>, host: &str) {
    log::warn!("the server rejected the stored token of {host} (HTTP 401)");
    match tokens.store.delete(host) {
        Ok(()) => log::info!("rejected token of {host} deleted"),
        Err(e) => log::warn!("rejected token of {host} not deleted: {e}"),
    }
}

/// `auth-required` or `auth-failed` with the `host`; the text is `<kind>:<host>`.
fn auth_error(code: ErrorCode, kind: &str, host: &str) -> CommandError {
    CommandError::coded(code, credentials::auth_error(kind, host)).with("host", host)
}
