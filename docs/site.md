# The public site

`site/` is the public site of Nixe on GitHub Pages: <https://gravionlabs.github.io/nixe/>. It is an [Astro Starlight](https://starlight.astro.build) site with the shared theme `@gravionlabs/helix-starlight`, a pnpm project of its own with its `package.json`, `pnpm-workspace.yaml` and lockfile, not part of the app's workspace. The pages are plain Markdown in `site/`, read in place. `docs/` is not published.

| File | What it is |
|---|---|
| `site/index.md` | The home page: what Nixe is, the features, the download buttons and the screenshots |
| `site/download.md` | The installers per platform and how to verify them |
| `site/guide/` | The user guide (#1319, #1330): one page per feature, a reference, and pages for school and teaching with steps, screenshots and examples to copy |
| `site/guide-sidebar.ts` | The sidebar of the guide; `site/tests/guide.test.ts` fails when a page of `site/guide/` is missing from it |
| `site/skill-catalog.ts`, `site/src/pages/guide/skills/[group].astro` | The skill catalog: one page per group of `skills/`, made from each `SKILL.md` (name, description, `argument-hint`, else the first line of its body) and `EXAMPLES.md` when the site is built |
| `site/downloads.ts` | Which asset of the latest release is the installer of a platform, the Android APK among them (matched by kind and architecture, never by the version) |
| `site/astro.config.mjs` | Title, navigation, logo, `site`, `base` from `SITE_BASE` (the workflow sets `/nixe/`), `og:image`; `starlight-links-validator` fails the build on a broken link or anchor |
| `site/src/content.config.ts` | The two collections: the Markdown pages (title from the first heading) and the skill catalog |
| `site/src/lib/` | The remark plugin of the pages (links, anchors, components), the sidebar and the pages that are a folder |
| `site/src/route-data.ts` | The canonical address of a page |
| `site/src/components/` | `<Screenshot>`, `<Downloads>`, and the overrides of `MarkdownContent` (puts them into a page) and `Hero` (the logo) |
| `site/public/screenshots/` | The pictures, written by `pnpm screenshots` |
| `site/public/social-preview.png` | The picture of a shared link, a copy of `.github/social-preview.png` (source: `.github/social-preview.svg`) |
| `site/tests/` | Tests of the download resolution, the sidebar, the skill catalog, the Markdown plugin, the pictures the pages name, and of a built site the `og:image`, the canonical addresses and the sitemap |

## Screenshots

The pictures come from the app itself: `pnpm screenshots` ([frontend/demo.md](frontend/demo.md)) writes `<name>-light.png` and `<name>-dark.png` of every view of `scripts/screenshots/views.mjs` into `site/public/screenshots`. A page shows one with

```md
<Screenshot src="editor-dark.png" light="editor-light.png" alt="…" caption="…" />
```

and the picture follows the theme of the site. A picture of the phone layout (`phone-*`) is shown narrow. They are taken in a browser with the demo backend, so `phone-settings` also lists pages that the phone apps do not use: the guide does not show it. A new picture is a new view in `views.mjs`; when a view of the app changes, run `pnpm screenshots <name>` and commit the pictures. `site/tests/screenshots.test.ts` fails when a page names a picture that does not exist or leaves out a theme or the alt text.

`pnpm screenshots` uses the demo server on port 1422 and reuses one that already answers there: stop a server of another checkout first, or the pictures show its code.

## Guide

The guide is for people who use Nixe, not for developers: what a feature is for, numbered steps, a screenshot, examples to copy and what to do when something goes wrong. It names the labels of the app as they are, so a renamed button or command changes its page too. The sidebar groups the pages by task (Start, Write and find, Read and collect, Sync, Agents, School and teaching, Reference). A new page goes into `site/guide/` and into `guide-sidebar.ts`; it shows at least one screenshot (`site/tests/guide.test.ts`). The examples of agent scripts were checked with `agent-scripts validate`.

A page that has a folder of the same name is that folder's `index.md` (`guide/skills/index.md`), because GitHub Pages answers `/guide/skills` with the folder, not with `skills.html`. The catalog of a new skill group needs an entry in `GROUPS` of `site/skill-catalog.ts`; the test fails without one.

The pictures of the guide that need data the seeded demo vault lacks add it before the app starts: `window.__demoNotes` (vault-relative path and text, for example the books of the bases pages) and `window.__demoDialog` (the folder a picker returns, the answer of a question).

## Downloads

`<Downloads />` asks the GitHub API for the latest release when the page opens and links each button to its installer. Without JavaScript, or when the API does not answer, every button leads to the page of the latest release. A new installer kind or architecture of `release.yml` gets its pattern in `site/downloads.ts` and a name in `site/tests/downloads.test.ts`.

## Build and checks

```bash
cd site
pnpm install --frozen-lockfile
pnpm test    # Vitest
pnpm build   # into site/dist; a broken link fails it
pnpm dev     # local preview with reload
```

The search (Pagefind) works in a built site only: `pnpm preview`.

## Writing a page

A page is plain Markdown. It needs no front matter; its first `# ` heading is the title. Callouts are Starlight asides (`:::tip[Title]`, `:::caution[Title]`). Links are written relative to the address of the page (`./git-sync#sync`, `../download`) or from the root of the site (`/download`); the plugin adds the base. A heading keeps the anchor VitePress gave it (`Sync & Tools` is `#sync-tools`), so links from outside stay valid. `<Screenshot … />` and `<Downloads />` stand on a line of their own.

The addresses have no `.html` and no trailing slash (`build.format: "preserve"`), except the folders `/guide/` and `/guide/skills/`, whose files the config moves to `index.html`.

## Shared links and search engines

Every page names `social-preview.png` as its `og:image` and `twitter:image`: the name, the pitch and a screenshot of the editor with its backlinks, 1280 × 640 px. The source is `.github/social-preview.svg`; after a change export it (`rsvg-convert -w 1280 -h 640 .github/social-preview.svg -o .github/social-preview.png`), copy the PNG to `site/public/social-preview.png` (no check compares the two) and upload it under Settings > General > Social preview of the repository, which has no API. Its canonical link and `og:url` are its published address: `site/src/route-data.ts` sets them, because Starlight would take the built file (`download.html/`). Starlight writes `sitemap-index.xml` because `site` is set. There is no `robots.txt`: crawlers read it at the host root only, which a project site does not own, so the sitemap (<https://gravionlabs.github.io/nixe/sitemap-index.xml>) is submitted in Google Search Console instead.

## Deployment

`.github/workflows/pages.yml` calls the reusable workflow `GravionLabs/ci/.github/workflows/pages.yml`, which uploads `site/dist`. A pull request to `main` or `release/**` tests and builds the site as a dry run when it touches `site/`, `skills/`, the workflow or a file outside `site/` that a test of the site reads: `docs/app-store/en-US/*.txt`, `AndroidManifest.xml` and `PrivacyInfo.xcprivacy`. `src/testing/site-workflow-paths.spec.ts` collects these files from `site/tests/` and fails when the filter of `pages.yml` misses one; a test writes such a path as one literal (`../docs/…`). A push to `main` (a release) deploys it. The Pages source of the repository is "GitHub Actions" (Settings → Pages). The input `deploy: false` in `pages.yml` builds without publishing.

Renovate updates the packages of `site/` with the others; `site/pnpm-workspace.yaml` holds the same 7 days minimum release age and, like the app's workspace, exempts `@gravionlabs/helix-*` from it. `@gravionlabs/helix-starlight` is pinned on its own, apart from the helix packages of the app.
