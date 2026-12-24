# ADR 0013: PDF tab: PDF.js, sandbox and storage

- Status: Accepted
- Date: 2026-12-01
- Issues: #752 (PBI #830)

## Context

A PDF of the vault opens in the default app of the system today. Nixe is to open it as a tab, so
that course material, scans and exported documents are read next to the notes: scroll and zoom,
find in the document, follow its links, show its outline, keep the reading position and later take
highlights (#753). As for books ([ADR 0009](0009-epub-reader-foliate-js-sandbox-and-storage.md)),
four questions come first: which library renders a PDF, what a PDF may do inside the app, how its
bytes reach the WebView, and where reading data lives.

A PDF is untrusted input. It may carry scripts, forms, embedded files and links. The WebView of
Nixe has access to the Tauri commands.

## Decision

### Library: PDF.js

The tab renders with [PDF.js](https://github.com/mozilla/pdf.js) (`pdfjs-dist`, Apache-2.0) in the
WebView, loaded on demand like the editor, so that a window without a PDF does not load it.

- **Build:** the `legacy` build, for the older system WebViews that Nixe runs in.
- **Layer:** the viewer components of `pdfjs-dist` (`PDFViewer`, `EventBus`, `PDFLinkService`,
  `PDFFindController`) inside Nixe chrome, not the full viewer application. They bring page
  virtualisation, the text layer, links and find; toolbar, panels and theme are Nixe's own.
- **Why not the system:** the PDF support of the system WebView differs per platform and gives the
  app no access to the page, the text selection and the outline, which the reading position and the
  highlights need.

### Sandbox

Unlike a book, a PDF is not HTML: PDF.js parses it in a worker and draws it into canvas and text
layers of the app document. There is no frame between the document and the app, so the rules are
that nothing of a PDF is ever executed or acted on:

- **No scripts.** Scripting is never enabled (`enableScripting: false`, no scripting manager), and
  the scripting sandbox (`pdf.sandbox`) and its engine (`quickjs-eval`) are not bundled. Options
  that let PDF.js evaluate code are off where they exist (`isEvalSupported: false`; the current
  package, 6.5, has no such option), and `script-src` stays `'self'`.
- **No forms and no editing.** The annotation mode is `ENABLE`, not the default `ENABLE_FORMS`; the
  annotation editor is disabled (`AnnotationEditorType.DISABLE`); XFA stays off.
- **No embedded files.** Attachments and file annotations are neither listed nor opened nor saved;
  the viewer gets no download manager.
- **Links.** A link to a place in the document moves the tab there. A link leaves the app only when
  it is `http`, `https` or `mailto`, and then through the system opener. Every other target is
  ignored, and the WebView never navigates to a link of a PDF. This holds for link annotations and
  for the links PDF.js makes from URLs in the text.
- **No reach.** A PDF gets no network access and no Tauri command.

### Content security policy

The only widening is that `connect-src` gains `'self'`, so that the CMaps, the standard fonts, the
ICC profiles and other bundled data of PDF.js load from the app itself.

- The worker is a bundled file of the app (`script-src 'self'` covers it); no `blob:` worker.
- No `'wasm-unsafe-eval'`: wasm is off (`useWasm: false`), and the JavaScript fallbacks of the
  image decoders (JBIG2, JPEG 2000) are bundled. Colour conversion through ICC profiles needs wasm
  and has no fallback; such colours are shown without the profile.

### Files are read through the Rust core

The WebView never opens a PDF itself. A Tauri command reads the file and returns the bytes, which
go to PDF.js as data. The core checks the canonical path against the vault and the open roots, as
`read_epub` does for books, accepts only a regular `.pdf` file and refuses one above **200 MB**
(scans are larger than books). The `asset:` protocol is not used for the tab.

### Storage

- **The PDF is never written.**
- **Reading position:** one JSON file per PDF in `.nixe/pdf/` of the vault,
  `{"root": "<root name>", "path": "<path relative to the root>", "page": …, "offset": …}`, with the
  rules of `.nixe/epub/`: the same naming, an atomic write, a size limit, and a damaged file is
  ignored. It travels with Git. A moved or renamed PDF opens at its start, and a sync conflict copy
  of a position file is ignored.
- **Highlights** (#753) are text in the vault and are decided there.

### Platforms

There is no PDF tab on iOS (Objective #751); iOS keeps today's behavior.

## WebKitGTK check

Pending. The PBI that opens a PDF as a tab (#833) checks PDF.js in WebKitGTK on Linux with this
content security policy and records the result here.

## Alternatives

- **PDF support of the system WebView:** differs per platform and gives no access to page, text
  selection and outline.
- **An `iframe` with the file:** renders with the system viewer, with the same limits, and widens
  the frame sources.
- **`asset:` protocol or `file:` URLs for the bytes:** the WebView would read the file system
  directly and bypass the root check of the Rust core.
- **Own rendering UI on the core API of PDF.js:** page virtualisation, text layer, links and find
  would be written and maintained again, although the viewer components have them.
- **Reading data in the app data directory:** it would not sync with the vault and not be readable
  as text.
- **Reading data written into the PDF:** it changes the user's document, and in a vault every change
  adds the whole binary to the Git history again.

## Consequences

- A dependency (`pdfjs-dist`) with its data files joins the app and makes the installers larger;
  nothing of it is loaded until a PDF is opened.
- The content security policy gets `connect-src 'self'`; the test of the policy
  (`src-tauri/tests/it/csp.rs`) changes with it.
- No frame separates a PDF from the app: a flaw of PDF.js that runs code is held back by
  `script-src 'self'` alone, so updates of `pdfjs-dist` matter and the options above are tested.
- PDFs with forms can be read but not filled; some colours and large images may look different or
  decode more slowly than with wasm.
- The following PBIs of #752 implement the command, the bundling and the CSP change, the tab and
  the reading position; the user docs are written with them.
