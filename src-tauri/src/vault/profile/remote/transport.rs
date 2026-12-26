//! What the fetch of a profile repository asks the network besides libgit2, and how its errors
//! are worded.

use std::time::Duration;

use base64::{engine::general_purpose::STANDARD, Engine as _};
use git2::ErrorClass;

use super::REPOSITORY_MISSING;
use crate::credentials::{host_of, TokenStore};
use crate::gitsync::{is_github_https, proxy};

/// Refuses a URL whose server answers with a redirect or shows no repository. libgit2 follows a
/// redirect on the same host whatever it is told, for example to the new owner of a renamed
/// repository. The token goes to the host of `url` only, as for the fetch.
pub(super) fn refuse_redirect(
    url: &str,
    store: &dyn TokenStore,
    through: Option<&str>,
) -> Result<(), String> {
    if !url.starts_with("http") {
        return Ok(());
    }
    let config = ureq::Agent::config_builder()
        .max_redirects(0)
        .max_redirects_will_error(false)
        .http_status_as_error(false)
        .timeout_global(Some(Duration::from_secs(30)));
    let agent = proxy::agent(config, through.map(str::to_owned));
    let mut request = agent.get(format!(
        "{}/info/refs?service=git-upload-pack",
        url.trim_end_matches('/')
    ));
    if let Some(host) = host_of(url).filter(|_| is_github_https(url)) {
        if let Some(token) = store.get(&host)? {
            let basic = STANDARD.encode(format!("x-access-token:{token}"));
            request = request.header("Authorization", format!("Basic {basic}"));
        }
    }
    let answer = request
        .call()
        .map_err(|e| proxy::request_failed(through, &e))?;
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
