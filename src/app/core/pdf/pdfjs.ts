import type { PDFDocumentProxy } from "pdfjs-dist/legacy/build/pdf.mjs";

/**
 * The only door to PDF.js (ADR 0013). The library is imported on demand, so a window without a PDF
 * never loads it; its worker, CMaps, standard fonts and the non-wasm image decoders are files of the
 * app, copied by the `assets` entry of `angular.json` into `pdfjs/` of the build output.
 */

/** The folder of the build output that holds the files of PDF.js. */
export const PDFJS_ASSET_DIR = "pdfjs/";

/**
 * The safety options of ADR 0013, set nowhere else. `document` goes to `getDocument`, `viewer` to
 * the viewer components of the PDF tab.
 *
 * - No wasm, so the CSP needs no `'wasm-unsafe-eval'`: the JavaScript fallbacks of the JBIG2 and
 *   JPEG 2000 decoders run instead (`wasmUrl` points at them). ICC colours need wasm and are shown
 *   without their profile, so the profiles are not bundled.
 * - No eval: PDF.js 6.5 has no `isEvalSupported` option and evaluates no code; `script-src` stays
 *   `'self'` (`src-tauri/tests/csp.rs`).
 * - No scripting: neither `enableScripting` nor a scripting manager, and `pdf.sandbox` is not bundled.
 * - No XFA forms.
 */
export const PDF_SAFETY = {
  document: { useWasm: false, enableXfa: false },
  viewer: { enableScripting: false },
} as const;

/** Same-origin URLs of the bundled files of PDF.js below `base` (the URL of the app document). */
export function pdfjsAssetUrls(base: string): {
  workerSrc: string;
  cMapUrl: string;
  standardFontDataUrl: string;
  wasmUrl: string;
} {
  const url = (path: string) => new URL(`${PDFJS_ASSET_DIR}${path}`, base).href;
  return {
    workerSrc: url("pdf.worker.min.mjs"),
    cMapUrl: url("cmaps/"),
    standardFontDataUrl: url("standard_fonts/"),
    wasmUrl: url("wasm/"),
  };
}

/**
 * Parses `bytes` as a PDF and returns its document (page count, outline, pages). The buffer is handed
 * to the worker of PDF.js and is detached afterwards. A broken file and a password-protected one
 * (not supported) reject with a readable `Error`. `pdf.loadingTask.destroy()` closes the document
 * and its worker.
 */
export async function openPdfDocument(bytes: Uint8Array): Promise<PDFDocumentProxy> {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const { workerSrc, ...urls } = pdfjsAssetUrls(document.baseURI);
  pdfjs.GlobalWorkerOptions.workerSrc = workerSrc;
  // Without an `onPassword` handler, a password-protected file rejects with a `PasswordException`.
  const task = pdfjs.getDocument({
    data: bytes,
    cMapPacked: true,
    ...urls,
    ...PDF_SAFETY.document,
  });
  try {
    return await task.promise;
  } catch (error) {
    throw pdfError(error);
  }
}

function pdfError(error: unknown): Error {
  const name = error instanceof Error ? error.name : "";
  const message = error instanceof Error ? error.message : String(error);
  if (name === "PasswordException") return new Error("Password-protected PDFs are not supported.");
  if (name === "InvalidPDFException") return new Error(`This file is not a valid PDF: ${message}`);
  return new Error(`The PDF could not be read: ${message}`);
}
