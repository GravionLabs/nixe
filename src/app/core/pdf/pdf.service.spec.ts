// @vitest-environment jsdom
import "@angular/compiler";
import { readFileSync } from "node:fs";
import { TestBed } from "@angular/core/testing";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const { invoke, openPath, platform } = vi.hoisted(() => ({
  invoke: vi.fn(),
  openPath: vi.fn(),
  platform: { kind: "desktop" },
}));
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn() }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn() }));
vi.mock("@tauri-apps/plugin-opener", () => ({ openPath }));
vi.mock("@gravionlabs/helix-desktop", () => ({
  getHxPlatform: () => platform.kind,
  getHxPlatformKind: (p: string) => p,
}));

import { WorkspaceService } from "../workspace/workspace.service";
import { PdfService } from "./pdf.service";

describe("PdfService", () => {
  beforeAll(async () => {
    TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting());
    // Node has no module worker: PDF.js runs its worker in this thread when it finds it loaded.
    (globalThis as { pdfjsWorker?: unknown }).pdfjsWorker =
      await import("pdfjs-dist/legacy/build/pdf.worker.mjs");
  });

  beforeEach(() => {
    invoke.mockReset();
    openPath.mockReset().mockResolvedValue(undefined);
    platform.kind = "desktop";
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        {
          provide: WorkspaceService,
          useValue: { extraRoots: () => [{ dirPath: "/papers" }, { dirPath: null }] },
        },
      ],
    });
  });

  afterEach(() => vi.restoreAllMocks());

  it("reads the PDF through the core with the further roots and parses it", async () => {
    invoke.mockResolvedValue([...readFileSync("fixtures/vault/assets/doc.pdf")]);
    // Under Node, PDF.js only warns that the bundled font URL is not a file.
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    vi.spyOn(console, "log").mockImplementation(() => undefined);

    const file = await TestBed.inject(PdfService).load("/papers/doc.pdf");
    try {
      expect(invoke).toHaveBeenCalledWith("read_pdf", {
        path: "/papers/doc.pdf",
        roots: ["/papers"],
      });
      expect(file.path).toBe("/papers/doc.pdf");
      expect(file.title).toBe("doc.pdf");
      expect(file.document.numPages).toBe(2);
    } finally {
      file.destroy();
    }
  });

  it("fails with the refusal of the core", async () => {
    invoke.mockRejectedValue("PDF too large (limit 200 MB): /papers/big.pdf");

    await expect(TestBed.inject(PdfService).load("/papers/big.pdf")).rejects.toMatch("too large");
  });

  it("fails with the error of PDF.js for a file that is no PDF", async () => {
    invoke.mockResolvedValue([...new TextEncoder().encode("not a pdf")]);

    await expect(TestBed.inject(PdfService).load("/papers/bad.pdf")).rejects.toThrow(
      /not a valid PDF/,
    );
  });

  it("has a PDF tab on the desktop and none on a mobile system", () => {
    expect(TestBed.inject(PdfService).tabSupported).toBe(true);

    platform.kind = "mobile";
    TestBed.resetTestingModule();
    expect(TestBed.inject(PdfService).tabSupported).toBe(false);
  });

  it("hands a file to the system opener", async () => {
    await TestBed.inject(PdfService).openWithSystem("/papers/doc.pdf");

    expect(openPath).toHaveBeenCalledWith("/papers/doc.pdf");
  });

  describe("reading position", () => {
    const papers = "/papers";
    function service(): PdfService {
      TestBed.resetTestingModule();
      TestBed.configureTestingModule({
        providers: [
          {
            provide: WorkspaceService,
            useValue: {
              vaultRoot: () => "/home/me/Vault",
              extraRoots: () => [{ dirPath: papers, name: "Papers" }],
            },
          },
        ],
      });
      return TestBed.inject(PdfService);
    }
    const writes = () => invoke.mock.calls.filter(([c]) => c === "write_pdf_position");

    beforeEach(() => vi.useFakeTimers());
    afterEach(() => vi.useRealTimers());

    it("reads the position by root name and relative path from the PDF folder", async () => {
      invoke.mockResolvedValue(
        JSON.stringify({ root: "Papers", path: "a/doc.pdf", page: 3, offset: 0.25 }),
      );

      expect(await service().position("/papers/a/doc.pdf")).toEqual({ page: 3, offset: 0.25 });
      expect(invoke).toHaveBeenCalledWith("read_pdf_position", { key: "Papers:a/doc.pdf" });
      expect(invoke).not.toHaveBeenCalledWith("read_epub_position", expect.anything());
    });

    it("names a PDF of the vault by the vault folder", async () => {
      invoke.mockResolvedValue(null);

      expect(await service().position("/home/me/Vault/doc.pdf")).toBeNull();
      expect(invoke).toHaveBeenCalledWith("read_pdf_position", { key: "Vault:doc.pdf" });
    });

    it("ignores a missing, damaged, foreign or failing file without an error", async () => {
      const s = service();
      const of = (value: Record<string, unknown>) =>
        JSON.stringify({ root: "Papers", path: "doc.pdf", page: 1, offset: 0, ...value });
      for (const text of [
        null,
        "{",
        "[]",
        "3",
        of({ path: "other.pdf" }),
        of({ root: "Books" }),
        of({ page: 0 }),
        of({ page: 1.5 }),
        of({ page: "2" }),
        of({ offset: -0.1 }),
        of({ offset: 1.1 }),
        of({ offset: null }),
        JSON.stringify({ root: "Papers", path: "doc.pdf", cfi: "epubcfi(/6/4)" }),
      ]) {
        invoke.mockResolvedValue(text);
        expect(await s.position("/papers/doc.pdf"), String(text)).toBeNull();
      }
      invoke.mockRejectedValue("no vault is open");
      expect(await s.position("/papers/doc.pdf")).toBeNull();
      invoke.mockReset();
      expect(await s.position("/elsewhere/doc.pdf")).toBeNull();
      expect(invoke).not.toHaveBeenCalled();
    });

    it("writes plain JSON once the position has rested, the last one only", () => {
      invoke.mockResolvedValue(undefined);
      const s = service();

      s.savePosition("/papers/doc.pdf", { page: 2, offset: 0.5 });
      vi.advanceTimersByTime(500);
      s.savePosition("/papers/doc.pdf", { page: 3, offset: 0.125 });
      vi.advanceTimersByTime(999);
      expect(writes()).toHaveLength(0);
      vi.advanceTimersByTime(1);

      expect(writes()).toHaveLength(1);
      const [, args] = writes()[0];
      expect(args.key).toBe("Papers:doc.pdf");
      expect(JSON.parse(args.content)).toEqual({
        root: "Papers",
        path: "doc.pdf",
        page: 3,
        offset: 0.125,
      });
    });

    it("keeps the positions of two PDFs apart", () => {
      invoke.mockResolvedValue(undefined);
      const s = service();

      s.savePosition("/papers/a.pdf", { page: 2, offset: 0 });
      s.savePosition("/papers/b.pdf", { page: 5, offset: 0 });
      s.flushPosition("/papers/a.pdf");

      expect(writes().map(([, a]) => [a.key, JSON.parse(a.content).page])).toEqual([
        ["Papers:a.pdf", 2],
      ]);
      vi.advanceTimersByTime(1000);
      expect(writes().map(([, a]) => [a.key, JSON.parse(a.content).page])).toEqual([
        ["Papers:a.pdf", 2],
        ["Papers:b.pdf", 5],
      ]);
    });

    it("flushes at once, silently on failure, and the next change writes again", async () => {
      invoke.mockRejectedValueOnce("disk full").mockResolvedValue(undefined);
      const s = service();

      s.savePosition("/papers/doc.pdf", { page: 1, offset: 0.5 });
      s.flushPosition("/papers/doc.pdf");
      await Promise.resolve();
      s.flushPosition("/papers/doc.pdf");
      expect(writes()).toHaveLength(1);

      s.savePosition("/papers/doc.pdf", { page: 2, offset: 0 });
      vi.advanceTimersByTime(1000);
      expect(writes()).toHaveLength(2);
    });

    it("writes nothing for a PDF outside every root", () => {
      const s = service();

      s.savePosition("/elsewhere/doc.pdf", { page: 2, offset: 0 });
      s.flushPosition("/elsewhere/doc.pdf");

      expect(writes()).toHaveLength(0);
    });
  });
});
