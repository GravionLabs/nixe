# The public site

`site/` is the public site of Nixe on GitHub Pages: <https://gravionlabs.github.io/nixe/>. It is a VitePress project of its own, with its `package.json` and an npm lockfile, and is not part of the app's pnpm setup. `docs/` is not published.

| File | What it is |
|---|---|
| `site/index.md` | The home page: what Nixe is, the features, the download buttons and the screenshots |
| `site/download.md` | The installers per platform and how to verify them |
| `site/guide/` | The user guide (#1319, #1330): one page per feature, a reference, and pages for school and teaching with steps, screenshots and examples to copy |
| `site/guide-sidebar.ts` | The sidebar of the guide; `site/tests/guide.test.ts` fails when a page of `site/guide/` is missing from it |
| `site/skill-catalog.ts`, `site/guide/skills/[group].*` | The skill catalog: one page per group of `skills/`, made from each `SKILL.md` (name, description, `argument-hint`, else the first line of its body) and `EXAMPLES.md` when the site is built |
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

## Guide

The guide is for people who use Nixe, not for developers: what a feature is for, numbered steps, a screenshot, examples to copy and what to do when something goes wrong. It names the labels of the app as they are, so a renamed button or command changes its page too. The sidebar groups the pages by task (Start, Write and find, Read and collect, Sync, Agents, School and teaching, Reference). A new page goes into `site/guide/` and into `guide-sidebar.ts`; it shows at least one screenshot (`site/tests/guide.test.ts`). The examples of agent scripts were checked with `agent-scripts validate`.

A page that has a folder of the same name is that folder's `index.md` (`guide/skills/index.md`), because GitHub Pages answers `/guide/skills` with the folder, not with `skills.html`. The catalog of a new skill group needs an entry in `GROUPS` of `site/skill-catalog.ts`; the test fails without one.

The pictures of the guide that need data the seeded demo vault lacks add it before the app starts: `window.__demoNotes` (vault-relative path and text, for example the books of the bases pages) and `window.__demoDialog` (the folder a picker returns, the answer of a question).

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

VitePress reads `{{ … }}` outside a code block as a Vue expression: a page that shows template placeholders inline wraps them in `::: v-pre` (`guide/daily-notes.md`).
