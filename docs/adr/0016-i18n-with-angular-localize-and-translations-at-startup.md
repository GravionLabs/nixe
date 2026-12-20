# ADR 0016: i18n with @angular/localize and translations loaded at startup

- Status: Accepted (owner, 2026-12-19)
- Date: 2026-12-04
- Issues: #327, #315

## Context

Nixe is an English-only app. Feature #315 plans its translation. The approach was decided in #315 but
written down only as decisions there, with no ADR. The text reaches the user in three places:

- the Angular frontend (templates and component text),
- the native menu, built in the Tauri 2 Rust core,
- the errors of the Rust core, which reach the user through the frontend.

The CLI and the MCP server stay English: their output is read by tools and by developers, not by the
user of the app.

## Decision

- The frontend uses `@angular/localize`. English is the source language: the message ids and the
  English text are in the code, and a missing translation falls back to English.
- The translation of the chosen language is loaded at startup, before the first view renders. A
  language change takes effect after a restart; it is not applied to the running app.
- The native menu and the Rust core do not use a library. The core sends errors as stable codes; the
  frontend maps each code to a translated message. The menu labels come from the same catalog at
  startup.
- Message id scheme: a stable, dotted id per message, for example `links.archive.failed`, chosen by the
  feature that adds the text. The id is never reused for another meaning; the English text may change
  without changing the id.
- Translation files live in the frontend source tree under the translation directory of the project,
  one file per language, in the XLIFF format that `@angular/localize` extracts from the templates.
  The Rust core keeps only the error codes; its menu labels are in the same per-language files.
- A missing translation is found by a check after the extraction step: a marked message without a
  translation in a language file fails it. The extraction only sees marked texts; a ratchet counts the
  unmarked ones. At runtime a missing translation shows the English text; the check, not the user,
  finds the gap.

## Consequences

- The frontend build produces one bundle that loads one translation at startup. A restart is needed to
  change the language, which keeps the code paths simple.
- Every user-visible text needs an id from the start. `ng extract-i18n` does not report a text that
  is not marked; the `i18n-unmarked` ratchet ([ratchets.md](../ratchets.md)) fails on a new one it
  recognizes.
- The Rust core must return codes, not sentences, for every error the user sees.
- The CLI and the MCP server are out of scope and need no translation work.

## Alternatives

- **Transloco.** A third-party runtime library that switches languages in the running app and loads
  catalogs lazily. Rejected: the app does not need a language switch without a restart, and a runtime
  library adds a dependency and a second way to find missing translations, where `@angular/localize`
  already belongs to the Angular toolchain.
- **Own signal-based catalog.** A small service that holds the messages in a signal and looks them up
  at runtime. Rejected: it would own the extraction of ids, the translation files and the check for
  missing translations, all of which `@angular/localize` already provides.
- **One build per language.** Separate builds, one per language. Rejected: it multiplies the build and
  the release artifacts for every language and does not fit the one installed app that picks its
  language in its settings.

## As built

Checked on 2026-12-20, two points of the decision were built differently:

- The translation files are JSON, not XLIFF: `src/locale/messages.json` (extracted source) and
  `src/locale/messages.de.json`. `scripts/i18n-check.mts` finds missing translations.
- The labels of the native menu are not in these files: they are a table with the English and German text in
  `src-tauri/src/menu.rs`.
