// @vitest-environment jsdom
import { globSync, readFileSync } from "node:fs";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import {
  PDF_SAFETY,
  PDF_VIEWER_OPTIONS,
  PDF_VIEWER_STYLES,
  loadPdfViewer,
  openPdfDocument,
  pdfjsAssetUrls,
  pdfjsImagesUrl,
} from "./pdfjs";

const bytes = (path: string) => new Uint8Array(readFileSync(path));

describe("openPdfDocument", () => {
  beforeAll(async () => {
    // Node has no module worker: PDF.js runs its worker in this thread when it finds it loaded.
    (globalThis as { pdfjsWorker?: unknown }).pdfjsWorker =
      await import("pdfjs-dist/legacy/build/pdf.worker.mjs");
  });

  afterEach(() => vi.restoreAllMocks());

  it("returns the pages and the outline of a PDF", async () => {
    // Under Node, PDF.js reads font data from the file system and only warns that the URL is not
    // there, which shows where it looks: the bundled files of the app's own origin.
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
    const pdf = await openPdfDocument(bytes("fixtures/vault/assets/doc.pdf"));
    try {
      expect(pdf.numPages).toBe(2);
      const outline = await pdf.getOutline();
      expect(outline.map((item) => item.title)).toEqual(["Chapter 1", "Chapter 2"]);
      const page = await pdf.getPage(2);
      const text = await page.getTextContent();
      expect(text.items.map((item) => ("str" in item ? item.str : "")).join(" ")).toContain(
        "Chapter 2",
      );
      const warnings = [...warn.mock.calls, ...log.mock.calls].flat().join("\n");
      expect(warnings).toContain(`${document.baseURI}pdfjs/standard_fonts/`);
    } finally {
      await pdf.loadingTask.destroy();
    }
  });

  it("rejects broken bytes with a readable error", async () => {
    await expect(openPdfDocument(new TextEncoder().encode("not a pdf"))).rejects.toThrow(
      /not a valid PDF/,
    );
  });

  it("closes the loading task and its worker of a PDF that fails to open", async () => {
    const { PDFWorker } = await import("pdfjs-dist/legacy/build/pdf.mjs");
    const destroy = vi.spyOn(PDFWorker.prototype, "destroy");

    await expect(openPdfDocument(new TextEncoder().encode("not a pdf"))).rejects.toThrow(
      /not a valid PDF/,
    );

    expect(destroy).toHaveBeenCalledOnce();
  });

  it("rejects a password-protected PDF as not supported", async () => {
    await expect(openPdfDocument(bytes("fixtures/pdf/protected.pdf"))).rejects.toThrow(
      "Password-protected PDFs are not supported.",
    );
  });
});

describe("pdfjsAssetUrls", () => {
  it("points at the bundled files of the app's own origin", () => {
    expect(pdfjsAssetUrls("http://tauri.localhost/index.html")).toEqual({
      workerSrc: "http://tauri.localhost/pdfjs/pdf.worker.min.mjs",
      cMapUrl: "http://tauri.localhost/pdfjs/cmaps/",
      standardFontDataUrl: "http://tauri.localhost/pdfjs/standard_fonts/",
      wasmUrl: "http://tauri.localhost/pdfjs/wasm/",
    });
    expect(pdfjsImagesUrl("http://tauri.localhost/index.html")).toBe(
      "http://tauri.localhost/pdfjs/images/",
    );
  });

  it("names files that the assets of angular.json copy into the output", () => {
    const angular = JSON.parse(readFileSync("angular.json", "utf8"));
    const assets: { glob: string; input: string; output: string }[] =
      angular.projects.nixe.architect.build.options.assets;
    const output = new Set(
      assets.flatMap((asset) =>
        globSync(asset.glob, { cwd: asset.input }).map((file) => `${asset.output}/${file}`),
      ),
    );
    const urls = pdfjsAssetUrls("http://app/");
    const path = (url: string) => new URL(url).pathname.slice(1);

    expect(output).toContain(path(urls.workerSrc));
    expect(output).toContain(`${path(urls.cMapUrl)}Adobe-Japan1-UCS2.bcmap`);
    expect(output).toContain(`${path(urls.standardFontDataUrl)}FoxitSerif.pfb`);
    expect(output).toContain(`${path(urls.standardFontDataUrl)}LiberationSans-Regular.ttf`);
    expect(output).toContain(`${path(urls.wasmUrl)}openjpeg_nowasm_fallback.js`);
    expect(output).toContain(`${path(urls.wasmUrl)}jbig2_nowasm_fallback.js`);
    for (const icon of ["paperclip", "note", "comment", "pushpin"])
      expect(output).toContain(`${path(pdfjsImagesUrl("http://app/"))}annotation-${icon}.svg`);
    // ADR 0013: no wasm, no scripting engine and no scripting sandbox in the output.
    const forbidden = [...output].filter((file) => /\.wasm$|quickjs|sandbox/.test(file));
    expect(forbidden).toEqual([]);
  });
});

describe("the way to PDF.js", () => {
  it("is the dynamic import of the loader; other code imports at most its types", () => {
    const sources = globSync("src/**/*.ts").filter((file) => !file.endsWith(".spec.ts"));
    const statics = sources.filter((file) =>
      /^\s*import\s+(?!type\b)[^;]*?from\s+["']pdfjs-dist/m.test(readFileSync(file, "utf8")),
    );
    expect(statics).toEqual([]);
    const dynamics = sources.filter((file) =>
      /\bimport\(\s*["']pdfjs-dist/.test(readFileSync(file, "utf8")),
    );
    expect(dynamics).toEqual(["src/app/core/pdf/pdfjs.ts"]);
  });
});

describe("PDF_SAFETY", () => {
  it("keeps wasm, XFA and scripting off", () => {
    expect(PDF_SAFETY).toEqual({
      document: { useWasm: false, enableXfa: false },
      viewer: { enableScripting: false },
    });
  });
});

describe("PDF_VIEWER_OPTIONS", () => {
  it("are the text layer on, links without forms and the annotation editor off of PDF.js", async () => {
    const api = await import("pdfjs-dist/legacy/build/pdf.mjs");
    expect(PDF_VIEWER_OPTIONS).toEqual({
      textLayerMode: 1,
      annotationMode: api.AnnotationMode.ENABLE,
      annotationEditorMode: api.AnnotationEditorType.DISABLE,
    });
  });
});

describe("loadPdfViewer", () => {
  it("returns the viewer components and adds their style sheet once", async () => {
    const links = () => document.head.querySelectorAll('link[data-nixe="pdf-viewer"]');
    const loading = loadPdfViewer();
    const again = loadPdfViewer();
    // jsdom loads no style sheets: the link reports its load itself.
    await vi.waitFor(() => expect(links().length).toBe(1));
    links()[0].dispatchEvent(new Event("load"));

    const [viewer] = await Promise.all([loading, again]);

    expect(typeof viewer.PDFViewer).toBe("function");
    expect(typeof viewer.EventBus).toBe("function");
    expect((links()[0] as HTMLLinkElement).href).toBe(
      new URL(PDF_VIEWER_STYLES, document.baseURI).href,
    );
    expect(links().length).toBe(1);
  });

  it("is a lazy style bundle of angular.json that holds pdf_viewer.css in a cascade layer", () => {
    const angular = JSON.parse(readFileSync("angular.json", "utf8"));
    const styles: (string | { input: string; bundleName: string; inject: boolean })[] =
      angular.projects.nixe.architect.build.options.styles;
    const bundle = styles.find((s) => typeof s === "object" && s.bundleName === "pdf-viewer");

    expect(bundle).toEqual({
      input: "src/pdf-viewer.css",
      bundleName: "pdf-viewer",
      inject: false,
    });
    expect(`${bundle && typeof bundle === "object" ? bundle.bundleName : ""}.css`).toBe(
      PDF_VIEWER_STYLES,
    );
    expect(readFileSync("src/pdf-viewer.css", "utf8")).toContain(
      '@import "pdfjs-dist/legacy/web/pdf_viewer.css" layer(pdfjs);',
    );
  });
});
