# ADR 0024: Releases from main with GitVersion, built and published by release.yml

- Status: Proposed
- Date: 2026-12-20
- Issues: #1637, #2047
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
- `.github/workflows/release.yml` does the whole release and builds first: a draft release without a git tag is
  created; the build jobs upload into it; after its assets are checked, `gh-release` commits the changelog and tags
  `v<version>` in one atomic push, only for the commit that was built, and publishes the draft (#2047).
- Pull requests to `main` and manual runs build unsigned and publish nothing.

The order of the jobs, the assets, the signing and the secrets are described in [releasing.md](../releasing.md), which
is the reference for the details.

## Consequences

- Every merge into `main` releases, also one that is not the release pull request.
- A failed build or check leaves a draft release, visible only with write access, and no commit and no tag.
- A push to `main` during a build makes that run stop before its first write; the next run takes over the draft when it
  has the same version. The draft of a version that is given up is deleted by hand
  ([releasing.md](../releasing.md#a-failed-release-and-a-version-that-is-given-up)).

## Alternatives

- **The build triggered by a `v*` tag push (ADR 0001).** Not built: the version, the draft release and the installers
  come from one run on `main`, so no second workflow run has to be started by a pushed tag.
