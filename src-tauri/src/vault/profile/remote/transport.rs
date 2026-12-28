//! What the fetch of a profile repository asks the network besides libgit2, and how its errors
//! are worded.

use std::cell::Cell;
use std::time::Duration;

use base64::{engine::general_purpose::STANDARD, Engine as _};
use git2::{ErrorClass, FetchOptions, RemoteRedirect, Repository};

use super::{CANDIDATE, REPOSITORY_MISSING};
use crate::credentials::host_of;
use crate::gitprovider::Tokens;
use crate::gitsync::{callbacks, proxy, Auth};

/// Refuses a URL whose server answers with a redirect or shows no repository. libgit2 follows a
/// redirect on the same host whatever it is told, for example to the new owner of a renamed
/// repository. The token goes to the host of `url` only, as for the fetch.
pub(super) fn refuse_redirect(
    url: &str,
    tokens: Tokens<'_>,
    route: &proxy::Route,
) -> Result<(), String> {
    if !url.starts_with("http") {
        return Ok(());
    }
    let config = ureq::Agent::config_builder()
        .max_redirects(0)
        .max_redirects_will_error(false)
        .http_status_as_error(false)
        .timeout_global(Some(Duration::from_secs(30)));
    let agent = proxy::agent(config, route);
    let mut request = agent.get(format!(
        "{}/info/refs?service=git-upload-pack",
        url.trim_end_matches('/')
    ));
    if let Some(host) = host_of(url).filter(|_| tokens.hosts.is_allowed_https(url)) {
        if let Some(token) = tokens.store.get(&host)? {
            let basic = STANDARD.encode(format!("x-access-token:{token}"));
            request = request.header("Authorization", format!("Basic {basic}"));
        }
    }
    let answer = request
        .call()
        .map_err(|e| proxy::request_failed(route.proxy(), &e))?;
    let status = answer.status();
    if status.is_redirection() {
        return Err(
            "the server answers with a redirect, which is not followed; the repository was moved or renamed"
                .into(),
        );
    }
    match status.as_u16() {
        // 401: the fetch says whether it is the token.
        200..=299 | 401 => Ok(()),
        403 | 404 | 410 | 451 => Err(REPOSITORY_MISSING.into()),
        code => Err(format!("network: the server answered with status {code}")),
    }
}

/// Fetches the default branch of the remote at `url` into [`CANDIDATE`], through the proxy of
/// Git. Redirects are not followed, and the transfer stops beyond `limit` bytes (`too_large`).
pub(super) fn transfer(
    repo: &Repository,
    url: &str,
    auth: Option<&Auth>,
    limit: usize,
    too_large: &Cell<bool>,
) -> Result<(), git2::Error> {
    // Not a named one: nothing about it is written to the configuration of the clone.
    let mut remote = repo.remote_anonymous(url)?;
    if remote.url().unwrap_or_default() != url {
        return Err(git2::Error::from_str(
            "the Git configuration of this computer replaces the URL (insteadOf)",
        ));
    }
    let mut cb = callbacks(auth);
    cb.transfer_progress(|p| {
        let over = p.received_bytes() > limit;
        too_large.set(too_large.get() || over);
        !over
    });
    let mut options = FetchOptions::new();
    options
        .remote_callbacks(cb)
        .follow_redirects(RemoteRedirect::None)
        .download_tags(git2::AutotagOption::None)
        .update_fetchhead(false)
        .proxy_options(proxy::options());
    let spec = format!("+HEAD:{CANDIDATE}");
    remote
        .fetch(&[spec], Some(&mut options), None)
        .map_err(|e| worded(proxy::explain(e, Some(repo), None, url)))
}

/// An error of a transfer in words the app has a message for.
pub(super) fn worded(e: git2::Error) -> git2::Error {
    match e.class() {
        ErrorClass::Net | ErrorClass::Http | ErrorClass::Ssl => {
            git2::Error::from_str(&format!("network: {}", e.message()))
        }
        _ => e,
    }
}

#[cfg(test)]
mod tests;
