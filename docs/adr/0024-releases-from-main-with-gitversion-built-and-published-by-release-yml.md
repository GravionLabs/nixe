# ADR 0024: Releases from main with GitVersion, built and published by release.yml

- Status: Proposed
- Date: 2026-12-20
- Issues: #1637
- Supersedes: [ADR 0001](0001-release-versioning-automation.md)

## Context

[ADR 0001](0001-release-versioning-automation.md) planned GitVersion-driven releases with the actions of
[GravionLabs/ci](https://github.com/GravionLabs/ci). It kept the build matrix behind a `v*` tag push and referenced the
actions with `@main`. Nixe was built differently: no tag push starts a build, and the actions are referenced with `@v1`.

## Decision

- A push to `main`, the merge of the release pull request (`release/next` into `main`), is the release. No tag is pushed
  by hand.
- GitVersion computes the version (`GitVersion.yml`, `GravionLabs/ci/versioning/determine-version@v1`). The release
  build writes it into `package.json`, `src-tauri/tauri.conf.json` and `src-tauri/Cargo.toml`; the versions in the
  repository are placeholders.
- `.github/workflows/release.yml` does the whole release: `gh-release` writes the changelog, tags `v<version>` and
  creates a draft; the build jobs upload into it; the draft is published only after its assets are checked.
- Pull requests to `main` and manual runs build unsigned and publish nothing.

The order of the jobs, the assets, the signing and the secrets are described in [releasing.md](../releasing.md), which
is the reference for the details.

## Consequences

- Every merge into `main` releases, also one that is not the release pull request.
- A failed job leaves a draft release; the tag and the changelog commit are already on `main`.

## Alternatives

- **The build triggered by a `v*` tag push (ADR 0001).** Not built: the version, the draft release and the installers
  come from one run on `main`, so no second workflow run has to be started by a pushed tag.
