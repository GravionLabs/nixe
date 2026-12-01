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
});
