// @vitest-environment jsdom
import { signal } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn() }));

import { CommandRegistry } from "../commands/command-registry";
import { EditorService } from "../editor/editor.service";
import { DocumentService } from "../file/document.service";
import { IndexService } from "../index/index.service";
import { ShellService } from "../shell/shell.service";
import { TabsService } from "../tabs/tabs.service";
import { VaultOpsService } from "../workspace/vault-ops.service";
import { WorkspaceService } from "../workspace/workspace.service";
import { PluginHost } from "./plugin-host";
import type { NoteLeaf } from "./plugin-workspace";
import type { TFile } from "./vault-files";

const DEMO = { id: "demo", name: "Demo", version: "1.0.0" };
const MAIN = `const o = require("obsidian");
  module.exports = class extends o.Plugin { onload() { globalThis.demo = { plugin: this, o }; } };`;

interface FakeTab {
  id: number;
  doc: { path: ReturnType<typeof signal<string | null>> };
  view: ReturnType<typeof signal<string | null>>;
}
const fakeTab = (id: number, path: string | null = null): FakeTab => ({
  id,
  doc: { path: signal(path) },
  view: signal(null),
});

interface Workspace {
  getActiveFile(): TFile | null;
  openLinkText(link: string, source: string, newLeaf?: unknown): Promise<void>;
  getLeaf(newLeaf?: unknown): NoteLeaf;
  getLeavesOfType(type: string): NoteLeaf[];
  on(name: string, cb: (...args: never[]) => unknown): unknown;
  offref(ref: unknown): void;
}

describe("plugin workspace", () => {
  const disk = new Map<string, string>();
  const active = signal<FakeTab>(fakeTab(1));
  const openPreview = vi.fn<(path: string, options: unknown) => Promise<void>>();
  const openInNewTab = vi.fn<(path: string, options: unknown) => Promise<void>>();
  const activate = vi.fn();
  let tabs: FakeTab[];
  let host: PluginHost;

  const demo = () =>
    (globalThis as unknown as { demo: { plugin: { app: { workspace: Workspace } } } }).demo;
  const workspace = () => demo().plugin.app.workspace;
  const show = (path: string | null) => active().doc.path.set(path === null ? null : `/v/${path}`);

  beforeAll(() => {
    TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting());
  });

  beforeEach(async () => {
    vi.spyOn(console, "info").mockImplementation(() => {});
    disk.clear();
    for (const path of ["Home.md", "a/Note.md", "b/Note.md", "Daily/2026-01-02.md", "pic.png"])
      disk.set(`/v/${path}`, "");
    tabs = [fakeTab(1), fakeTab(2, "/v/Home.md")];
    active.set(tabs[0]);
    openPreview.mockReset().mockResolvedValue();
    openInNewTab.mockReset().mockResolvedValue();
    activate.mockReset();
    vi.mocked(invoke).mockReset();
    vi.mocked(invoke).mockImplementation((command: string, args?: unknown) => {
      if (command === "index_status")
        return Promise.resolve({ state: "ready", done: 0, total: 0, notes: 0, error: null });
      if (command === "read_vault_file" || command === "read_text_file")
        return Promise.resolve(disk.get((args as { path: string }).path) ?? "");
      return Promise.resolve();
    });
    vi.mocked(listen).mockResolvedValue(() => {});
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        { provide: CommandRegistry, useValue: {} },
        { provide: EditorService, useValue: { handle: null } },
        { provide: DocumentService, useValue: { path: () => null } },
        { provide: ShellService, useValue: {} },
        {
          provide: TabsService,
          useValue: {
            activeTab: active,
            panes: () => [{ id: 7, tabs, activeId: 1 }],
            tabsOf: () => [],
            openPreview,
            openInNewTab,
            activate,
          },
        },
        { provide: VaultOpsService, useValue: {} },
        {
          provide: WorkspaceService,
          useValue: {
            vaultRoot: signal("/v"),
            vaultFiles: () => [...disk.keys()].map((p) => p.slice(3)),
          },
        },
      ],
    });
    await TestBed.inject(IndexService).init();
    host = TestBed.inject(PluginHost);
    await host.enable(DEMO, MAIN);
    TestBed.tick();
  });

  afterEach(async () => {
    await host.disable("demo");
    delete (globalThis as { demo?: unknown }).demo;
    vi.restoreAllMocks();
  });

  it("answers the active note as a TFile, and null without one", () => {
    expect(workspace().getActiveFile()).toBeNull();
    show("a/Note.md");
    const file = workspace().getActiveFile();
    expect(file?.path).toBe("a/Note.md");
    expect(file).toBe(
      (
        demo().plugin.app as unknown as { vault: { getAbstractFileByPath(p: string): unknown } }
      ).vault.getAbstractFileByPath("a/Note.md"),
    );
    active().view.set("settings");
    expect(workspace().getActiveFile()).toBeNull();
  });

  it("fires file-open when the active note changes, and active-leaf-change for a tab", () => {
    const opened: (string | null)[] = [];
    const leaves: unknown[] = [];
    workspace().on("file-open", (f: TFile | null) => void opened.push(f?.path ?? null));
    workspace().on("active-leaf-change", (leaf: unknown) => void leaves.push(leaf));
    TestBed.tick();
    expect(opened).toEqual([]);

    show("Home.md");
    TestBed.tick();
    expect(opened).toEqual(["Home.md"]);
    expect(leaves).toEqual([]);

    show("Home.md");
    TestBed.tick();
    expect(opened).toEqual(["Home.md"]);

    active.set(tabs[1]);
    TestBed.tick();
    // Another tab with the same note: a new leaf, the note is the same.
    expect(leaves).toEqual([workspace().getLeaf()]);
    expect(opened).toEqual(["Home.md"]);

    show("a/Note.md");
    TestBed.tick();
    expect(opened).toEqual(["Home.md", "a/Note.md"]);
  });

  it("stops the events with offref and when the plugin is disabled", async () => {
    const seen: unknown[] = [];
    const ref = workspace().on("file-open", (f: TFile | null) => void seen.push(f));
    TestBed.tick();
    workspace().offref(ref);
    show("Home.md");
    TestBed.tick();
    expect(seen).toEqual([]);

    workspace().on("file-open", (f: TFile | null) => void seen.push(f));
    await host.disable("demo");
    show("a/Note.md");
    TestBed.tick();
    expect(seen).toEqual([]);
  });

  describe("openLinkText", () => {
    it("resolves a name as the editor does: the unique basename, else the note's folder", async () => {
      await workspace().openLinkText("Home", "");
      expect(openPreview).toHaveBeenLastCalledWith("/v/Home.md", { anchor: null });
      // Two notes named Note: the one beside the source wins.
      await workspace().openLinkText("Note", "b/x.md");
      expect(openPreview).toHaveBeenLastCalledWith("/v/b/Note.md", { anchor: null });
      await workspace().openLinkText("Daily/2026-01-02", "Home.md");
      expect(openPreview).toHaveBeenLastCalledWith("/v/Daily/2026-01-02.md", { anchor: null });
    });

    it("passes the heading as the anchor and opens a new tab for a new leaf", async () => {
      await workspace().openLinkText("Home#Top", "", true);
      expect(openInNewTab).toHaveBeenCalledWith("/v/Home.md", { anchor: "Top" });
      expect(openPreview).not.toHaveBeenCalled();
    });

    it("opens nothing for a link that leads nowhere", async () => {
      await workspace().openLinkText("Missing", "Home.md");
      expect(openPreview).not.toHaveBeenCalled();
      expect(openInNewTab).not.toHaveBeenCalled();
    });
  });

  describe("getLeaf", () => {
    const fileOf = (path: string) =>
      (
        demo().plugin.app as unknown as { vault: { getAbstractFileByPath(p: string): TFile } }
      ).vault.getAbstractFileByPath(path);

    it("opens a file in the active tab, which is focused first", async () => {
      await workspace().getLeaf().openFile(fileOf("Daily/2026-01-02.md"));
      expect(activate).toHaveBeenCalledWith(7, 1);
      expect(openPreview).toHaveBeenCalledWith("/v/Daily/2026-01-02.md", { anchor: null });
    });

    it.each([true, "tab", "split", "window"])("opens a new tab for %s", async (kind) => {
      openInNewTab.mockClear();
      await workspace().getLeaf(kind).openFile(fileOf("Home.md"));
      expect(openInNewTab).toHaveBeenCalledWith("/v/Home.md", { anchor: null });
    });

    it("rejects a file that is no file of the vault", async () => {
      await expect(
        workspace()
          .getLeaf()
          .openFile({ path: "../x.md" } as TFile),
      ).rejects.toThrow(/Not a file of the vault/);
    });

    it("lists the leaves of the notes and shows their file", () => {
      const leaves = workspace().getLeavesOfType("markdown");
      expect(leaves).toHaveLength(1);
      expect(leaves[0]!.view?.file.path).toBe("Home.md");
      expect(workspace().getLeaf().view).toBeNull();
      expect(workspace().getLeavesOfType("nothing")).toEqual([]);
    });
  });
});
