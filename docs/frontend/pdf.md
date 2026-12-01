# PDF.js

The PDF tab (Feature #752) renders with PDF.js (`pdfjs-dist`, legacy build) under the rules of ADR
[0013](../adr/0013-pdf-tab-pdfjs-sandbox-and-storage.md). This page describes how the library gets
into the app; the tab follows with #833.

## Loader

`core/pdf/pdfjs.ts` is the only module that reaches PDF.js, and only through
`await import("pdfjs-dist/legacy/build/pdf.mjs")`: nothing of PDF.js is in the initial chunks, and a
window without a PDF never loads it. Other code imports the loader, never `pdfjs-dist` (types
excepted).

- `openPdfDocument(bytes)` parses the bytes and returns the `PDFDocumentProxy` (page count,
  outline, pages). The buffer goes to the worker and is detached. `pdf.loadingTask.destroy()` closes
  the document and its worker.
- Errors are readable: broken bytes give *This file is not a valid PDF: …*, a password-protected
  file *Password-protected PDFs are not supported.*, anything else *The PDF could not be read: …*.
- `PDF_SAFETY` holds the safety options of the ADR, set nowhere else: `useWasm: false` and
  `enableXfa: false` for the document, `enableScripting: false` for the viewer. PDF.js 6.5 has no
  `isEvalSupported` and evaluates no code. Check the option names when `pdfjs-dist` gets a new major
  version.

## Bundled files

The `assets` of `angular.json` copy the files PDF.js loads at run time into `pdfjs/` of the build
output (also of the demo build); `pdfjsAssetUrls(document.baseURI)` points PDF.js at them with
same-origin URLs:

| Output | From `node_modules/pdfjs-dist/` | Option |
| --- | --- | --- |
| `pdfjs/pdf.worker.min.mjs` | `legacy/build/` | `GlobalWorkerOptions.workerSrc` |
| `pdfjs/cmaps/` | `cmaps/` | `cMapUrl` |
| `pdfjs/standard_fonts/` | `standard_fonts/` | `standardFontDataUrl` |
| `pdfjs/wasm/` | the `*_nowasm_fallback.js` of `wasm/` and their licenses | `wasmUrl` |

No `.wasm` file, no ICC profile (they need wasm), no `pdf.sandbox` and no `quickjs-eval` are copied.

## Content security policy

`connect-src` is `'self' ipc: http://ipc.localhost`: `'self'` lets PDF.js fetch the CMaps and the
fonts from the app. The worker and the decoder fallbacks are scripts of the app, so `script-src`
stays `'self'`; there is no `'wasm-unsafe-eval'`. `src-tauri/tests/csp.rs` pins the policy.

Specs: `core/pdf/pdfjs.spec.ts` (with `fixtures/vault/assets/doc.pdf` and
`fixtures/pdf/protected.pdf`, see `fixtures/pdf/README.md`), `src-tauri/tests/csp.rs`.
