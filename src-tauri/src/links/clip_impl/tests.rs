use chrono::{DateTime, FixedOffset, TimeZone};
use std::path::{Path, PathBuf};

use super::*;
use crate::links::fetch::{Fetcher, Page};
use crate::links::{note, url, KnownUrls};
use crate::test_dir::TestDir;

mod archive;
mod clip;
mod stages;

fn at() -> DateTime<FixedOffset> {
    FixedOffset::east_opt(3600)
        .unwrap()
        .with_ymd_and_hms(2026, 11, 20, 9, 30, 0)
        .unwrap()
}

fn tmp(name: &str) -> TestDir {
    TestDir::nested(&format!("nixe-clip-{name}-"), "vault")
}

fn data(root: &Path) -> PathBuf {
    root.with_extension("data")
}

fn fixture(name: &str) -> Vec<u8> {
    std::fs::read(
        Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../fixtures/web")
            .join(name),
    )
    .unwrap()
}

/// A fetch that answers with a saved page and counts nothing: the network stays out.
fn serve(name: &'static str) -> impl Fn(&str) -> Result<Page, String> {
    move |_| {
        Ok(Page {
            bytes: fixture(name),
            content_type: Some("text/html".into()),
        })
    }
}

/// [`clip_with`] with the link notes of the index read now, as a single clip does.
fn clip_now(
    root: &Path,
    req: ClipRequest,
    now: &DateTime<FixedOffset>,
    fetcher: Fetcher,
) -> Result<ClipResult, ClipError> {
    clip_with(
        root,
        &mut KnownUrls::load(root, &data(root)),
        req,
        now,
        fetcher,
        None,
    )
}

fn no_network(url: &str) -> Result<Page, String> {
    panic!("fetched {url}")
}

fn request(url: &str) -> ClipRequest {
    ClipRequest {
        url: url.into(),
        ..ClipRequest::default()
    }
}

fn draft(req: &ClipRequest, html: Option<&str>, sourced: Sourced) -> Draft {
    let root = tmp("compose");
    let root = dunce::canonicalize(&root).unwrap();
    let meta = note::extract_metadata(html.unwrap_or_default());
    let sourced = Sourced {
        html: html.map(str::to_string),
        ..sourced
    };
    let given = req.url.trim();
    compose(
        &root,
        req,
        given,
        &url::normalize(given),
        &meta,
        &sourced,
        &at(),
        &mut Vec::new(),
    )
    .unwrap()
}
