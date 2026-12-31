# Demo build, e2e tests and screenshots

The app also runs in a plain browser, without Tauri and without the Rust core. That build serves
three things: the Playwright e2e tests (`pnpm e2e`), the screenshots for the docs and the site
(`pnpm screenshots`) and a quick look at a change (`pnpm start:demo`, port 1422).

## How the build works

`pnpm start:demo` runs `ng serve --configuration demo`. `tsconfig.demo.json` maps every
`@tauri-apps/*` module to a stand-in in `src/demo/tauri/` (`core.ts`, `event.ts`, `dialog.ts`,
`window.ts`, …). The stand-ins forward `invoke` and `listen` to a `DemoBackend`. The production
build excludes `src/demo`.

| Path | What it holds |
| --- | --- |
| `src/demo/tauri/` | The stand-ins of the `@tauri-apps/*` modules. |
| `src/demo/kit/backend.ts` | `DemoBackend`: the answer registry, the event emitter, the `Channel` stand-in and the failure on a command nobody answered. It imports nothing from the app. |
| `src/demo/kit/fake.ts` | `createFakeBackend(answers)`: the scripted variant, see below. |
| `src/demo/nixe/` | The answers of Nixe: `demo.ts` (the table), `data.ts` (fixed notes and a fixed clock), `vault.ts` (the in-memory vault), `git.ts` (a seeded Git history, open changes, a branch to review), `excluded.ts`. |
| `src/demo/e2e/` | Vitest specs that call the typed wrappers of the app against the demo backend, per area (Git view, History, Settings). |
| `e2e/` | The Playwright tests and their steps. |

### `DemoBackend`

`DemoBackend.invoke(command, args)` records the call in `window.__demoCalls`, then runs the answer
registered for the command. A command without an answer throws `UnansweredCommandError`, logs a
`console.error` and appends its name to `window.__demoFailures`. A new feature that calls a new
command therefore turns an e2e test red; it never shows a silent, empty panel.

Two registrations exist: `backend.fixed({ command: value })` answers with a copy of a value,
`backend.answer({ command: (args, backend) => … })` computes the answer from the arguments (and may
push an event with `backend.emit`).

### Add the answer for a new command

1. Add the command to `core/file/backend.ts` or `core/terminal/terminal-backend.ts` as usual.
2. In `src/demo/nixe/demo.ts` answer it: a constant in `backend.fixed({…})`, or a function in
   `backend.answer({…})` that works on `vault`, `git` or the other in-memory state. Put new data in
   `data.ts` so the notes and the clock stay fixed.
3. A command that cannot make sense in a browser (it writes to a disk, needs a network, rewrites
   notes in the Rust core) goes to `src/demo/nixe/excluded.ts` instead, with its reason.
4. Run `pnpm test`. `src/demo/nixe/demo.spec.ts` fails when a command is neither answered nor
   excluded, when an excluded command is answered after all and when `excluded.ts` names a command
   the app no longer has.
5. Add a spec to `src/demo/e2e/` for an answer with logic (the Git history, the workspaces).

## The two variants

| | Demo (default) | Fake (`?backend=fake`) |
| --- | --- | --- |
| Answers | The whole seeded vault of `src/demo/nixe/`. | Only what the test gives. Every other command fails the test by name. |
| Use it for | Smoke tests of whole views and the screenshots. | Interaction tests that assert an action by the call it made. |
| Example | `e2e/smoke.e2e.ts` | `e2e/interaction.e2e.ts`, answers in `e2e/fake-vault.ts` |

The fake variant takes its answers from `window.__demoScript` (an init script, which `ready` sets
from its `script` option) and from `window.__demo.answer(command, value)` at runtime.
`window.__demo.emit(event, payload)` pushes an event and `window.__demo.calls(command?)` lists the
recorded calls.

Use the **demo** variant when the test only needs the app to show something realistic: it starts, a
note opens, a panel lists the links. Use the **fake** variant when the test must prove that an action
reached the backend (`write_text_file` with this content) or when it needs a state the seeded vault
does not have: a test lists what it needs, so a command it did not expect fails it.

## Add an e2e test

1. Put the test in `e2e/<area>.e2e.ts` and import `test` and `expect` from `./fixtures`, not from
   `@playwright/test`. The fixture fails every test on a `pageerror`, a `console.error` or an entry
   of `window.__demoFailures`.
2. Start with `await ready(page)` (demo) or `await ready(page, { fake: true, script: FAKE_VAULT })`
   (fake; add the commands your test needs to a copy of `FAKE_VAULT`).
3. Use the steps of `e2e/steps.ts` (`openNote`, `openPalette`, `openSearch`, `toggleBacklinks`, …)
   and add a new one there when two tests or a screenshot need it.
4. Select by role and name, as a user sees the page. Wait on a condition (`expect`, `expect.poll`):
   the oxlint rule `nixe-e2e/no-wait-for-timeout` rejects `waitForTimeout`.
5. Assert an action on the fake variant with `takeCalls(page, "command")`:

```ts
await expect
  .poll(async () => (await takeCalls(page, "write_text_file")).at(-1)?.args)
  .toEqual({ path: FAKE_NOTE, content: expect.stringContaining("Added by the test.") });
```

## Run the tests

`pnpm e2e` runs `playwright test` (`playwright.config.ts`) against the demo dev server (it starts
`pnpm start:demo` or reuses a running one) in Chromium, in a light and a dark project, with reduced
motion. The light project runs every test. The dark project runs only the tests tagged `@theme`, those
whose result depends on the theme (the comment in `playwright.config.ts` says when a test gets the tag);
with `E2E_DARK_ALL=1` it runs every test. Only the release sets it: `release.yml` runs all tests of both
themes on a push to `main`, and nothing is published when they fail ([releasing.md](../releasing.md#order-of-a-release)). `e2e/epub.e2e.ts` and `e2e/pdf.e2e.ts` also run in a `webkit` project (the engine of the app
on Linux and macOS, see [epub.md](epub.md) "Keys" and [pdf.md](pdf.md) "Tests"). The first run needs
`pnpm exec playwright install chromium webkit`. CI runs the tests in three
parallel `e2e` jobs (Chromium 1/2, Chromium 2/2, WebKit; a matrix in `.github/workflows/ci.yml`), so that
each stays well below the 8 minutes of `globalTimeout`. A new Playwright project needs an entry there.
The jobs are a required check for frontend changes: they are part of the `needs` of `ci` and skipped
for a pull request that changes no frontend path. A failed one uploads its report and traces.
In CI only the retry of a failed test records a trace.

### A test that needs the retry

In CI a failed test runs once more. One that passes then leaves the job green, so
`scripts/report-flaky-e2e.mts` reads the JSON report of the run (`test-results/report.json`) and lists
these tests, with project and file, in the summary of each `e2e` job. A test that is not in the list
of known ones also gets a warning annotation. The job does not fail: a slow runner does not block a
merge.

For a new one:

1. Run it repeatedly, under load as on the runner:
   `CI=1 pnpm e2e <file> --project=<project> --repeat-each=20`. With `CI` the retry records a trace.
2. Fix the cause in the test or in the app, usually a missing wait on a condition.
3. If it cannot be fixed now, open an issue. To list the test as known, add a line to
   `scripts/ratchets/baselines/e2e-flaky.txt`:
   `#<issue> › <project> › <file> › <title>`, the title with its `describe` blocks, joined by ` › `.
   The list can only shrink ([ratchets.md](../ratchets.md)): a new entry fails the `ratchets` check, and
   the owner merges it by hand.

Remove the line when the test is fixed.

### Accessibility scan

`e2e/a11y.e2e.ts` runs axe (`@axe-core/playwright`, tags `wcag2a`, `wcag2aa`, `wcag21aa`) on these
screens of the demo build:

| Screen (key in the baseline) | What it shows |
| --- | --- |
| `start` | The start page. |
| `editor` | The editor with a note. |
| `command-palette` | The command palette. |
| `search` | The search panel. |
| `backlinks` | The backlinks panel. |
| `settings` | The settings tab. |
| `graph` | The graph tab. |
| `new-vault` | The new-vault dialog. |
| `git-review` | The Git view with the review of a suggestion and its diff. |
| `links` | The Links view with its link cards. |
| `history` | The note history with the version list and the diff of a version. |
| `terminal` | The terminal panel below a note. axe does not read the text the terminal itself draws. |
| `script-trust` | The dialog that asks to trust a script. |
| `code-block` | A note with a code block of each kind of the highlight theme: keyword, name, string, comment, an added line of a diff and a section heading of an ini block. The spec takes the scripted backend (`?backend=fake`) for it. |
| `phone-note` | A note on a phone (390 px). |
| `phone-drawer` | The drawer on a phone (393 px) with its sections. |
| `tasks` | The Tasks view with the open tasks of the vault. |
| `tags` | The Tags view with the tags of the vault. |
| `tag-menu` | The Tags view with the menu of its actions open. |
| `tag-rename` | The dialog that renames a tag, with the hints about a merge and the missing undo. The spec takes the scripted backend (`?backend=fake`) without Git for it. |
| `base-table` | A base as a table. The spec adds two books and their base to the demo vault. |
| `base-cards` | The same base as cards. |
| `base-list` | The same base as a list. |
| `vault-health` | The vault health tab. The demo vault has no problems, so the spec takes the scripted backend (`?backend=fake`) with a report that fills the broken links, missing headings, orphans, duplicates and unused attachments. Dead links are not checked. |
| `bookmarks` | The Bookmarks view with a bookmarked note. |
| `pdf` | The PDF tab with the sample PDF. |
| `epub` | The EPUB reader with the sample book. |
| `mind-map` | The mind map tab of a note. |
| `phone-tab-overview` | The tab overview on a phone (390 px). The note behind it has no code block: axe reads the dimmed page as well. |

The project `light` runs all rules of these tags. The project `dark` runs `color-contrast` alone, as
only the colors differ; the scans are tagged `@theme`, so it scans every screen also outside of a release; its key in the baseline ends in ` (dark)` (`"editor (dark)"`). A violation of
impact `serious` or `critical` fails the run. The helper is `e2e/a11y.ts`.

The violations that already exist are in `e2e/a11y-baseline.json`, a list of rule ids per screen. It
shrinks: a rule that is not listed for the screen fails, and a listed rule that no longer occurs
fails as stale until you remove it. Fix a new violation instead of adding it. A new entry needs a
reason in the table below, such as a defect of Helix with its issue. An entry covers the rule on the
whole screen, so another element that breaks a listed rule on that screen passes.
To scan a new screen, add it to `SCREENS` of the spec and to the table above.

| Entry | Reason |
| --- | --- |
| `scrollable-region-focusable` of `command-palette` | Helix: the box that scrolls in `hx-quick-pick` takes no focus. The focus stays in the field, and the arrow keys scroll the selected row into view. |

A dependency update can remove a violation, mostly one of Helix. Its entry is then stale and the
scan fails, although the update is good. Finish the update in its own pull request: run
`pnpm e2e e2e/a11y.e2e.ts` on its branch, remove the entries it reports as stale from the baseline
and from the table above, and commit that to the same pull request. The baseline cannot be pruned
before: on the base branch the violations still occur. For the Renovate pull request this is a commit
on its branch. The helix crate moves with the npm packages ([updater.md](../updater.md)).

#### Contrast of controls

axe does not measure the border of a control, so `e2e/a11y.e2e.ts` also runs `measureControlContrast`
of `@gravionlabs/helix-lint/contrast` (#2213) on every screen above, in the projects `light` and `dark`,
with the base theme. It reports each control whose border, or fill where it has no border, has less than
3:1 against the surface behind it (WCAG 2.2, 1.4.11), and each control it cannot measure; what it looks
at is in [the docs of the check](https://github.com/GravionLabs/helix/blob/main/docs/LINT.md#contrast-of-controls).
The page is measured at rest: without transitions and with the pointer in the corner. The screens hold
forms (`settings`, `tag-rename`), open dialogs (`new-vault`, `script-trust`, `tag-rename`) and an open
menu (`tag-menu`).

A finding that stays is an entry of `e2e/contrast-baseline.json`. Its key is the last step of the
selector the check names, without positions and generated numbers (`button.hx-list-row.hx-list-row-current`, with
`not measured: ` before a control that could not be measured). It needs:

- `reason`: why the control is still recognized, or whose matter the color is;
- `found`: per screen how often it is found, as `[light, dark]`.

More findings than listed fail as new, fewer fail as stale, so the file only shrinks. A color the app
sets on a control is removed, not listed. The exception is the marking of a current row or tab, which
the lint rule does not cover: it may stay and be listed, and its `reason` names the token or the file
where the app sets the color and why it stays. The same run as above checks it:
`pnpm e2e e2e/a11y.e2e.ts`.

### The built app

The tests here run the frontend in a browser, without the core and without the CSP of the app. Whether the built app
starts, opens a vault and renders a note is checked by the `start-check` job of `ci.yml`
(`scripts/start-check-e2e.mjs`, [backend/tests.md](../backend/tests.md#start-check-of-the-built-app)). To run it locally:
`pnpm tauri build --debug --no-bundle`, then `node scripts/start-check-e2e.mjs src-tauri/target/debug/nixe` (on Linux
under `dbus-run-session -- xvfb-run -a`).

## Screenshots

`pnpm screenshots [name...] [--out <dir>]` writes `<name>-light.png` and `<name>-dark.png`
(default folder `site/public/screenshots`). `scripts/browser/playwright.mjs` installs Chromium when
it is missing, starts the demo server (or reuses the running one) and opens a page per theme with a
fixed clock, no animation and a 1280×800 window (the `phone-*` views narrow it to 393×852), so two runs give the same images.
`scripts/screenshots/views.mjs` lists the views (`start`, `editor`, `backlinks`, `settings-appearance`, `settings-toolbar`, `settings-locations`, `epub-reader`, `epub-highlight-menu`, `link-highlight-menu`, `pdf-reader`, `pdf-highlight-menu`, `clone`, `scripts`, `skills`, `script-trust`, `script-result`, `script-offered`, `links-dashboard`, `links-collection-menu`, `links-selected-collection`, `graph`, `new-vault`, `base-table`, `base-cards`, `base-kanban`, `git`, `git-compare`, `git-review`, `history`, `settings-sync`, `terminal`, `skill-tab`, `skill-run`, `new-vault-school`, `new-vault-teacher`, `graph-filters`, `mind-map`, `graph-local`, `graph-3d`, `graph-hover`, `daily-note`, `settings-shortcuts`, `settings-export`, `vault-config`, `search`, `tasks`, `tags`, `phone-editor`, `phone-reading`, `phone-note-sheet`, `phone-tab-overview`, `phone-drawer`, `phone-settings`; those of the phone layout are in `phone-views.mjs`, `tasks` and `tags` in `tag-views.mjs`) and has its own
step helpers in plain JavaScript; they are not the TypeScript steps of `e2e/steps.ts`, so a renamed
label is fixed in both places. To add a view, add an entry there with the steps a user would take.
An unknown view name is an error (exit 2); a command the demo does not answer fails the run with its
name; a failed view leaves `tmp/shots/failed-<name>-<theme>.png` (git-ignored).

A view that needs data the demo vault does not seed sets it before the app starts and reloads: `window.__demoNotes` adds files to the vault (vault-relative path and text, `openBooks` and `openBoard` of the bases pictures, `scripts/screenshots/books.mjs`), `window.__demoDialog` answers a folder picker or a question (`new-vault`, `terminal`). The demo answers `vault_profiles` with the built-in manifests of `src-tauri/profiles/` and the dry run of `vault_create_from_profiles` with the paths they create (`src/demo/nixe/profiles.ts`); creating a vault is refused, the demo has no disk.

### App Store screenshots

`pnpm screenshots:store [name...] [--out <dir>]` writes the screenshots of the App Store product page (#1741) to `docs/app-store/en-US/screenshots/<device>/<name>.png`, for the iPhone sizes App Store Connect asks for (`DEVICES` of `scripts/screenshots/store-views.mjs`: 6.9" 1320×2868 and 6.3" 1206×2622; the first App Store build is iPhone only, #1626). The page runs as an iPhone: its user agent (so `detectPlatform` gives `ios` and the phone layout applies), touch and a scale of 3. It is rendered between the status bar and the home indicator, as the device shows it: the top band repeats the first row of the app, the bottom band has the frame color (`--h-surface-frame`). The PNGs have no alpha channel, and two runs give the same files. `STORE_VIEWS` lists the views in upload order (`01-note`, `02-links`, `03-files`, `04-tasks`, `05-web-page`, `06-dark`, `07-search`: the drawer's search with a query, its header wraps the icon buttons to a row below the title, #1748); they navigate with the drawer of the phone layout. For the phone, the demo also answers `device_vaults` (the demo vault) and `share_queue_pending` (nothing shared). Take them on a Mac, where the fonts are those of the device; `test/app-store/screenshots.test.ts` checks the sizes, the count and the missing alpha channel.

The view `header` (`pnpm screenshots:store header`; without names it runs with the views) writes the header image of the product page (#1742) to `docs/app-store/en-US/header.png`, next to the folder of the screenshots: the universal asset of 5244×2950, which App Store Connect crops to 3840×1646 for the header. `scripts/screenshots/store-header.mjs` renders the app icon (`src-tauri/icons/icon-source.svg`), the name "Nixe Notes" and the claim of `docs/app-store/en-US/claim.txt` and fails when one of them leaves `SAFE`, the safe area of the universal asset cut with that of the header. The test checks the size and the missing alpha channel.

`node scripts/graph-bench.mjs` uses the same server and browser to measure the Graph tab with a
generated graph ([graph.md](graph.md#large-vaults)).
