# The public site

`site/` is the public site of Nixe on GitHub Pages: <https://gravionlabs.github.io/nixe/>. It is a VitePress project of its own, with its `package.json` and an npm lockfile, and is not part of the app's pnpm setup. `docs/` is not published.

| File | What it is |
|---|---|
| `site/index.md` | The home page: what Nixe is, the features, the download buttons and the screenshots |
| `site/download.md` | The installers per platform and how to verify them |
| `site/downloads.ts` | Which asset of the latest release is the installer of a platform (matched by kind and architecture, never by the version) |
| `site/.vitepress/config.mts` | Title, navigation, `base` from `SITE_BASE` (the workflow sets `/nixe/`), dead links fail the build |
| `site/.vitepress/theme/` | The components `<Screenshot>` and `<Downloads>` and their styles |
| `site/public/screenshots/` | The pictures, written by `pnpm screenshots` |
| `site/tests/` | Tests of the download resolution and of the pictures the pages name |

## Screenshots

The pictures come from the app itself: `pnpm screenshots` ([frontend/demo.md](frontend/demo.md)) writes `<name>-light.png` and `<name>-dark.png` of every view of `scripts/screenshots/views.mjs` into `site/public/screenshots`. A page shows one with

```md
<Screenshot src="editor-dark.png" light="editor-light.png" alt="…" caption="…" />
```

and the picture follows the theme of the site. A new picture is a new view in `views.mjs`; when a view of the app changes, run `pnpm screenshots <name>` and commit the pictures. `site/tests/screenshots.test.ts` fails when a page names a picture that does not exist or leaves out a theme or the alt text.

`pnpm screenshots` uses the demo server on port 1422 and reuses one that already answers there: stop a server of another checkout first, or the pictures show its code.

## Downloads

`<Downloads />` asks the GitHub API for the latest release when the page opens and links each button to its installer. Without JavaScript, or when the API does not answer, every button leads to the page of the latest release. A new installer kind or architecture of `release.yml` gets its pattern in `site/downloads.ts` and a name in `site/tests/downloads.test.ts`.

## Build and checks

```bash
cd site
npm ci
npm test        # Vitest
npm run build   # VitePress; a dead link fails it
npm run dev     # local preview with reload
```

## Deployment

`.github/workflows/pages.yml` calls the reusable workflow `GravionLabs/ci/.github/workflows/vitepress-pages.yml`. A pull request to `main` or `release/**` that touches `site/` or the workflow builds the site as a dry run; a push to `main` (a release) deploys it. The Pages source of the repository is "GitHub Actions" (Settings → Pages). The input `deploy: false` in `pages.yml` builds without publishing.

Renovate updates the packages of `site/` with the others (`site/.npmrc` holds the same 7 days minimum release age for npm).
