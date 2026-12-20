# ADR 0015: Highlights: one Markdown file each in the vault

- Status: Accepted (owner, 2026-12-19)
- Date: 2026-12-02
- Issues: #753 (PBI #822)

## Context

Nixe reads books ([ADR 0009](0009-epub-reader-foliate-js-sandbox-and-storage.md)), saved web pages
([ADR 0010](0010-links-a-bookmark-library-in-the-vault.md)) and PDFs
([ADR 0013](0013-pdf-tab-pdfjs-sandbox-and-storage.md)). A reader is to mark a passage, keep it with
a comment and jump back to it. ADR 0009 only says that highlights are text in the vault. Before the
reader UIs are built, the store has to be settled: where a highlight lives, how it is named, what
the file holds and how a note links to the passage.

A vault is synced by Git between devices. The same source is often read on two devices before
they sync, so the store must let both add highlights without a merge conflict. The book, the PDF
and the link note are never changed: a book or a PDF is not text Nixe owns, and a link note is
edited by the user.

## Decision

### One file per highlight in `.nixe/highlights/`

A highlight is one Markdown file:

```text
.nixe/highlights/<readable name>-<FNV-1a of key>/<id>.md
```

- **Folder per source.** The key of a source is `<root name>:<path relative to root>`, as for the
  reading position (`reading.rs`); the folder name is its readable last part and its 64-bit FNV-1a
  hash, so it never holds a path separator or `..`.
- **Id.** `<UTC time YYYYMMDDTHHMMSSZ>-<6 random hex>`. The commands accept no other shape, so an
  id never leaves its folder.
- **Why one file each.** Two devices that each add a highlight to the same source add two files:
  Git merges that without a conflict. A conflict only arises when both change the same highlight.
- **Writes** are atomic through a `.*.nixe-tmp` file; `add` never replaces an existing file.
  Removal deletes the file (Git history keeps it); there is no trash.
- **A damaged file** (no frontmatter, a missing key or anchor, no quote, a Git conflict marker) is
  left on disk and skipped by `list`; it never fails a command that does not name it.

### File format

Frontmatter with `type: highlight`, `kind` (`epub`, `link` or `pdf`), `root`, `path`, `created`
(ISO 8601 with offset) and the anchor keys of the kind; the body is the quote as the leading block
quote and, after it, the optional comment. The details are in [highlights.md](../highlights.md).

| Kind | Anchor |
|---|---|
| `epub` | `cfi`: the EPUB CFI of the range |
| `link` | `url`, `prefix`, `suffix`: a text quote anchor on the saved page; `url` finds the highlight again when the link note moves |
| `pdf` | `page` (from 1), `prefix`, `suffix`: a text quote anchor on the page |

### The passage link carries the id

A note links to a passage by the link to the source with the fragment `#highlight=<id>`: a relative
Markdown link `[Open passage](<path>#highlight=<id>)` inside the same root, `[[<Root>:<path>#highlight=<id>]]`
into another root. The reader looks the id up (`get`) and goes to its anchor, so a link stays valid
when the anchor format changes.

## Rejected

- **One JSON file per source.** Two devices that add a highlight change neighbouring entries of
  the same file: a Git conflict on every concurrent addition.
- **Writing into the source** (EPUB annotations, PDF annotations, the link note). It changes files
  Nixe does not own, and an EPUB or a PDF is a binary that Git cannot merge.
- **The anchor in the passage link.** A CFI or a text quote in a URL is long, has to be escaped and
  breaks when the anchor format changes; the id is short and stable.

## Consequences

- `type: highlight` files under `.nixe/` are walked by the index (`vault::walk_vault`); hiding them
  from the note lists is a separate PBI of #753.
- `.nixe/highlights/` is committed ([vault-git.md](../vault-git.md)).
- Highlights are readable and editable without Nixe: a Markdown file with a block quote.
