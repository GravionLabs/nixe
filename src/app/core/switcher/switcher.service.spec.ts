// @vitest-environment jsdom
import "@angular/compiler";
import { signal } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

import { backend } from "../file/backend";
import type { RootArg } from "../file/backend";
import { SettingsService } from "../settings/settings.service";
import { WorkspaceService } from "../workspace/workspace.service";
import { WorkspacesService } from "../workspace/workspaces.service";
import { MAX_RECENT } from "./recent-notes";
import { SwitcherService } from "./switcher.service";

describe("SwitcherService", () => {
  const vaultFiles = signal<string[] | null>(["Alpha.md", "Beta.md", "img.png"]);
  const searchRoots = signal<RootArg[] | null>(null);
  let switcher: SwitcherService;

  beforeAll(() => {
    TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting());
  });

  beforeEach(() => {
    vaultFiles.set(["Alpha.md", "Beta.md", "img.png"]);
    searchRoots.set(null);
    vi.restoreAllMocks();
    localStorage.clear();
    vi.spyOn(backend, "listVaultFiles").mockResolvedValue([]);
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        { provide: WorkspaceService, useValue: { vaultRoot: signal("/v"), vaultFiles } },
        { provide: WorkspacesService, useValue: { searchRoots } },
      ],
    });
    switcher = TestBed.inject(SwitcherService);
  });

  it("uses the index, including aliases", async () => {
    vi.spyOn(backend, "notes").mockResolvedValue([
      { path: "Home.md", title: "Home", aliases: ["Start"] },
    ]);
    await switcher.load();
    expect(switcher.search("start").matches[0]?.entry.path).toBe("Home.md");
  });

  it("falls back to the Markdown files when the index is unavailable", async () => {
    vi.spyOn(backend, "notes").mockRejectedValue("no index");
    await switcher.load();
    expect(switcher.search("").matches.map((m) => m.entry.path)).toEqual(["Alpha.md", "Beta.md"]);
  });

  it("lists recently opened notes first", async () => {
    vi.spyOn(backend, "notes").mockRejectedValue("no index");
    switcher.noteOpened("/v/Beta.md");
    switcher.noteOpened("/elsewhere/Alpha.md");
    switcher.noteOpened("/v/Alpha.md");
    switcher.noteOpened("/v/Beta.md");
    expect(switcher.recentNotes()).toEqual(["Beta.md", "Alpha.md"]);
    await switcher.load();
    expect(switcher.search("").matches.map((m) => m.entry.path)).toEqual(["Beta.md", "Alpha.md"]);
  });

  it("lists only the recent notes of the current vault", () => {
    const root = TestBed.inject(WorkspaceService).vaultRoot as unknown as ReturnType<
      typeof signal<string>
    >;
    switcher.noteOpened("/v/Alpha.md");
    root.set("/w");
    expect(switcher.recentNotes()).toEqual([]);
    switcher.noteOpened("/w/Gamma.md");
    expect(switcher.recentNotes()).toEqual(["Gamma.md"]);
    root.set("/v");
    expect(switcher.recentNotes()).toEqual(["Alpha.md"]);
  });

  it("keeps the recent notes per vault in the settings, at most MAX_RECENT (#1407)", () => {
    const settings = TestBed.inject(SettingsService);
    settings.recentNotes.set({ "/v": ["Old.md"], "/w": ["Other.md"] });
    expect(switcher.recentNotes()).toEqual(["Old.md"]);
    for (let i = 0; i < MAX_RECENT + 3; i++) switcher.noteOpened(`/v/${i}.md`);
    expect(settings.recentNotes()["/v"]).toHaveLength(MAX_RECENT);
    expect(settings.recentNotes()["/v"][0]).toBe(`${MAX_RECENT + 2}.md`);
    expect(settings.recentNotes()["/w"]).toEqual(["Other.md"]);
  });

  it("finds the recent notes again after a restart", () => {
    switcher.noteOpened("/v/Alpha.md");
    TestBed.tick();
    // A new app: the settings are read again from where the last one stored them.
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        { provide: WorkspaceService, useValue: { vaultRoot: signal("/v"), vaultFiles } },
        { provide: WorkspacesService, useValue: { searchRoots } },
      ],
    });
    expect(TestBed.inject(SwitcherService).recentNotes()).toEqual(["Alpha.md"]);
  });

  it("finds nothing for a query that matches no note", async () => {
    vi.spyOn(backend, "notes").mockRejectedValue("no index");
    await switcher.load();
    expect(switcher.search("zzz").matches).toEqual([]);
  });

  it.each(["plan", "a/plan", "Plan.md", "a/Plan.md", "MAP", "root:w a/plan"])(
    "knows the note named %s by file name, path or alias",
    async (typed) => {
      searchRoots.set([{ path: "/w", name: "W" }]);
      vi.spyOn(backend, "workspaceNotes").mockResolvedValue([
        { path: "a/Plan.md", title: "Plan", aliases: ["Map"], root: "W", rootPath: "/w" },
      ]);
      await switcher.load();
      expect(switcher.hasNoteNamed(typed)).toBe(true);
    },
  );

  it.each(["pla", "b/plan", "b/Plan.md", "root:other a/plan", ""])(
    "has no note named %j",
    async (typed) => {
      vi.spyOn(backend, "notes").mockResolvedValue([
        { path: "a/Plan.md", title: "Plan", aliases: [] },
      ]);
      await switcher.load();
      expect(switcher.hasNoteNamed(typed)).toBe(false);
    },
  );

  it("caps the list at 50 and says that more notes match", async () => {
    const notes = Array.from({ length: 51 }, (_, i) => ({
      path: `n${i}.md`,
      title: `n${i}`,
      aliases: [],
    }));
    vi.spyOn(backend, "notes").mockResolvedValue(notes);
    await switcher.load();
    expect(switcher.search("").matches).toHaveLength(50);
    expect(switcher.search("").truncated).toBe(true);
    expect(switcher.search("n1").truncated).toBe(false);
  });

  describe("PDFs (#835)", () => {
    const files = ["Alpha.md", "Papers/Report.PDF", "Papers/report notes.md", "book.epub", "x.pdf"];
    const index = [
      { path: "Alpha.md", title: "Alpha", aliases: [] },
      { path: "Papers/report notes.md", title: "report notes", aliases: [] },
    ];
    const found = (query: string) => switcher.search(query).matches.map((m) => m.entry.path);

    it("lists the PDFs of the file list next to the notes of the index", async () => {
      vaultFiles.set(files);
      vi.spyOn(backend, "notes").mockResolvedValue(index);
      await switcher.load();
      expect(found("")).toEqual([
        "Alpha.md",
        "Papers/report notes.md",
        "Papers/Report.PDF",
        "x.pdf",
      ]);
      expect(switcher.search("x.pd").matches[0]?.label).toBe("x.pdf");
    });

    it("ranks notes and PDFs by the same matcher", async () => {
      vaultFiles.set(files);
      vi.spyOn(backend, "notes").mockResolvedValue(index);
      await switcher.load();
      expect(found("report")).toEqual(["Papers/Report.PDF", "Papers/report notes.md"]);
      expect(found("report notes")).toEqual(["Papers/report notes.md"]);
    });

    it("lists them when the index is unavailable, each file once", async () => {
      vaultFiles.set(files);
      vi.spyOn(backend, "notes").mockRejectedValue("no index");
      await switcher.load();
      expect(found("")).toEqual([
        "Alpha.md",
        "Papers/report notes.md",
        "Papers/Report.PDF",
        "x.pdf",
      ]);
    });

    it("lists the PDFs of every root of a workspace, and root: narrows them", async () => {
      const roots = [
        { path: "/v", name: "Notes" },
        { path: "/w", name: "Wiki" },
        { path: "/gone", name: "Gone" },
      ];
      searchRoots.set(roots);
      vi.spyOn(backend, "workspaceNotes").mockResolvedValue([
        { root: "Notes", rootPath: "/v", path: "Todo.md", title: "Todo", aliases: [] },
      ]);
      vi.spyOn(backend, "listVaultFiles").mockImplementation(async (root) => {
        if (root === "/gone") throw new Error("gone");
        return root === "/w" ? ["Guide.md", "docs/spec.pdf"] : ["Todo.md", "spec.pdf"];
      });
      await switcher.load();
      expect(switcher.search("spec").matches.map((m) => [m.entry.rootPath, m.entry.path])).toEqual([
        ["/w", "docs/spec.pdf"],
        ["/v", "spec.pdf"],
      ]);
      expect(switcher.search("root:wiki spec").matches.map((m) => m.entry.root)).toEqual(["Wiki"]);
      expect(found("")).toEqual(["docs/spec.pdf", "spec.pdf", "Todo.md"]);
    });

    it("does not add PDFs to the recent notes by listing them", async () => {
      vaultFiles.set(files);
      vi.spyOn(backend, "notes").mockResolvedValue(index);
      await switcher.load();
      expect(switcher.recentNotes()).toEqual([]);
    });
  });

  describe("over a workspace (#117)", () => {
    const roots = [
      { path: "/v", name: "Notes" },
      { path: "/w", name: "My Wiki" },
    ];
    const notes = [
      { root: "Notes", rootPath: "/v", path: "Todo.md", title: "Todo", aliases: [] },
      { root: "My Wiki", rootPath: "/w", path: "Todo.md", title: "Todo", aliases: [] },
      { root: "My Wiki", rootPath: "/w", path: "Guide.md", title: "Guide", aliases: [] },
    ];

    it("lists the notes of all roots, each with its root", async () => {
      searchRoots.set(roots);
      const spy = vi.spyOn(backend, "workspaceNotes").mockResolvedValue(notes);
      await switcher.load();
      expect(spy).toHaveBeenCalledWith(roots);
      expect(switcher.search("todo").matches.map((m) => [m.entry.root, m.entry.path])).toEqual([
        ["Notes", "Todo.md"],
        ["My Wiki", "Todo.md"],
      ]);
    });

    it("narrows the list with root:", async () => {
      searchRoots.set(roots);
      vi.spyOn(backend, "workspaceNotes").mockResolvedValue(notes);
      await switcher.load();
      expect(switcher.search('root:"my wiki" todo').matches.map((m) => m.entry.rootPath)).toEqual([
        "/w",
      ]);
      expect(switcher.search("root:notes").matches.map((m) => m.entry.path)).toEqual(["Todo.md"]);
      expect(switcher.search("root:nothing").matches).toEqual([]);
    });

    it("uses the notes of the open folder when there is no workspace", async () => {
      const spy = vi.spyOn(backend, "workspaceNotes");
      vi.spyOn(backend, "notes").mockResolvedValue([{ path: "A.md", title: "A", aliases: [] }]);
      await switcher.load();
      expect(spy).not.toHaveBeenCalled();
      expect(switcher.search("").matches[0].entry.root).toBeUndefined();
    });
  });
});
