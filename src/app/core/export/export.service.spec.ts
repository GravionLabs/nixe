// @vitest-environment jsdom
import "@angular/compiler";
import { TestBed } from "@angular/core/testing";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({
  convertFileSrc: (path: string) => `asset://localhost/${encodeURIComponent(path)}`,
}));

import { signal } from "@angular/core";
import { DialogFake } from "../../../testing/dialog-fake";
import { DialogService } from "../dialog/dialog.service";
import { WorkspaceService } from "../workspace/workspace.service";
import { SettingsService } from "../settings/settings.service";
import { MermaidRenderer } from "../markdown/mermaid-renderer";
import { ExportService } from "./export.service";
import type { ExportOptions } from "./export-core";
import { fakeBackend } from "../../../testing/fake-backend";
import type { FakeBackend } from "../../../testing/fake-backend";
import { backend } from "../file/backend";

const options: ExportOptions = { dark: false, pageSize: "A4", pageBreaks: true };

const NOTES: Record<string, string> = {
  "/v/Part.md": "Embedded %%hidden embed comment%% text\n",
};

describe("ExportService", () => {
  let fake: FakeBackend;

  beforeAll(() => TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting()));

  let dialog: DialogFake;

  beforeEach(() => {
    dialog = new DialogFake();
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        { provide: DialogService, useValue: dialog },
        {
          provide: SettingsService,
          useValue: {
            math: signal(true),
            treeHidden: signal<string[]>([]),
            treeShowAll: signal(false),
            exportDark: signal(false),
            exportPageSize: signal("A4"),
            exportPageBreaks: signal(true),
          },
        },
      ],
    });
    fake = fakeBackend({
      readDataUri: async () => "data:image/png;base64,AAAA",
      writeExportFile: async () => undefined,
      listVaultFiles: async () => [],
    });
    fake.answer({ readTextFile: async (path) => NOTES[path] ?? "" });
  });

  const build = (text: string) =>
    TestBed.inject(ExportService).build(
      {
        path: "/v/Note.md",
        text,
        vaultRoot: "/v",
        vaultFiles: ["Note.md", "Part.md", "Other.md"],
        wikiRoot: null,
      },
      options,
    );

  it("writes one self-contained page: images inline, wikilinks plain, embeds resolved", async () => {
    const html = await build(
      "# Title\n\nSee [[Other|the other note]] and [[Missing]].\n\n![pic](pic.png)\n\n![[Part]]\n",
    );
    expect(html).toContain("<h1");
    expect(html).toContain("the other note");
    expect(html).not.toContain("wikilink");
    expect(html).toContain('src="data:image/png;base64,AAAA"');
    expect(html).not.toContain("asset://");
    expect(html).toContain("Embedded");
    expect(html).not.toMatch(/<script|<link|hidden embed comment/u);
  });

  it("shows a placeholder for a base block, also in an embedded note", async () => {
    NOTES["/v/Part.md"] = "```base\nviews: [] # embedded source\n```\n";
    try {
      const html = await build("```base\nviews: [] # own source\n```\n\n![[Part]]\n");
      expect(html.match(/<p class="base-placeholder">/gu)).toHaveLength(2);
      expect(html).not.toMatch(/own source|embedded source|data-base=/u);
    } finally {
      NOTES["/v/Part.md"] = "Embedded %%hidden embed comment%% text\n";
    }
  });

  it("leaves comments out", async () => {
    const html = await build("A %%inline secret%% B\n\n%%\nblock secret\n%%\n");
    expect(html).toContain("A");
    expect(html).not.toContain("secret");
  });

  it("removes its working copy from the page", async () => {
    await build("text");
    expect(document.body.children).toHaveLength(0);
  });

  it("writes the HTML of a request to its file", async () => {
    NOTES["/v/Note.md"] = "# Hi\n";
    const file = await TestBed.inject(ExportService).runRequest({
      note: "/v/Note.md",
      vaultRoot: "/v",
      format: "html",
      out: "/out/Note.html",
      dark: true,
      pageSize: "letter",
      headless: true,
    });
    expect(file).toBe("/out/Note.html");
    const [path, content] = vi.mocked(backend.writeExportFile).mock.calls[0]!;
    expect(path).toBe("/out/Note.html");
    expect(content).toContain('class="app-dark"');
    expect(content).toContain("size: Letter");
  });

  it("draws a timeline that is wider than the page vertically, without a script", async () => {
    const render = vi
      .spyOn(MermaidRenderer.prototype, "render")
      .mockImplementation(async (root) => {
        for (const pre of Array.from(root.querySelectorAll("pre.mermaid"))) {
          const figure = document.createElement("div");
          figure.className = "mermaid-diagram";
          figure.dataset["source"] = pre.textContent ?? "";
          figure.innerHTML = '<svg viewBox="0 0 3390 500"></svg>';
          pre.replaceWith(figure);
        }
      });
    const html = await build("```mermaid\ntimeline\n  2002 : LinkedIn\n```\n");
    render.mockRestore();
    expect(html).toContain('<div class="timeline-period">2002</div>');
    expect(html).not.toContain("<svg");
    expect(html).not.toContain("<script");
  });

  describe("exportSite", () => {
    function withVault(root: string | null): ExportService {
      TestBed.overrideProvider(WorkspaceService, { useValue: { vaultRoot: () => root } });
      return TestBed.inject(ExportService);
    }

    it("asks for the folder and the target and exports", async () => {
      vi.spyOn(dialog, "open").mockResolvedValueOnce("/v/docs").mockResolvedValueOnce("/site");
      fake.answer({ exportSite: async () => 7 });
      const result = await withVault("/v").exportSite();
      expect(result).toEqual({ out: "/site", pages: 7 });
      expect(backend.exportSite).toHaveBeenCalledWith("/v/docs", "/site");
    });

    it("does nothing when a dialog is cancelled", async () => {
      vi.spyOn(dialog, "open").mockResolvedValueOnce("/v/docs").mockResolvedValueOnce(null);
      expect(await withVault("/v").exportSite()).toBeNull();
      expect(backend.exportSite).not.toHaveBeenCalled();
    });

    it("needs a vault", async () => {
      await expect(withVault(null).exportSite()).rejects.toThrow("No vault");
    });
  });
});
