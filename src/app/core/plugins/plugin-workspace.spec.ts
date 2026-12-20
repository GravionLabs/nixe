// @vitest-environment jsdom
import { readFileSync } from "node:fs";

import { signal } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn() }));

import { CommandRegistry } from "../commands/command-registry";
import { DailyService } from "../daily/daily.service";
import { EditorService } from "../editor/editor.service";
import { DocumentService } from "../file/document.service";
import { IndexService } from "../index/index.service";
import { ShellService } from "../shell/shell.service";
import { TabsService } from "../tabs/tabs.service";
import { VaultOpsService } from "../workspace/vault-ops.service";
import { WorkspaceService } from "../workspace/workspace.service";
import { WorkspacesService } from "../workspace/workspaces.service";
import { enablePlugin, providePluginCodeStand } from "../../../testing/plugin-code";
import { PluginHost } from "./plugin-host";
import { PluginModals } from "./plugin-modals";
import { PluginViewRegistry } from "./plugin-views";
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
  getUnpinnedLeaf(): NoteLeaf;
  splitActiveLeaf(): NoteLeaf;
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
  const openPdf = vi.fn<(path: string, options?: { highlight?: string }) => Promise<void>>();
  const openEpub = vi.fn<(path: string, options?: { highlight?: string }) => Promise<void>>();
  const resolveLink = vi.fn<(t: string, n: string | null) => Promise<string | null | undefined>>();
  let emit: (changes: unknown) => void = () => {};
  let tabs: FakeTab[];
  let host: PluginHost;
  const daily = { folder: "", format: "", template: "" };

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
    for (const path of [
      "Home.md",
      "a/Note.md",
      "b/Note.md",
      "Daily/2026-01-02.md",
      "pic.png",
      "Book.epub",
      "Doc.pdf",
      "Only/Solo.md",
    ])
      disk.set(`/v/${path}`, "");
    tabs = [fakeTab(1), fakeTab(2, "/v/Home.md")];
    active.set(tabs[0]);
    openPreview.mockReset().mockResolvedValue();
    openInNewTab.mockReset().mockResolvedValue();
    activate.mockReset();
    openPdf.mockReset().mockResolvedValue();
    openEpub.mockReset().mockResolvedValue();
    resolveLink.mockReset().mockResolvedValue(undefined);
    vi.mocked(invoke).mockReset();
    vi.mocked(invoke).mockImplementation((command: string, args?: unknown) => {
      if (command === "index_status")
        return Promise.resolve({ state: "ready", done: 0, total: 0, notes: 0, error: null });
      if (command === "read_vault_file" || command === "read_text_file")
        return Promise.resolve(disk.get((args as { path: string }).path) ?? "");
      return Promise.resolve();
    });
    vi.mocked(listen).mockImplementation((name, handler) => {
      if (name === "vault-changed")
        emit = (changes) => handler({ event: name, id: 0, payload: changes as never });
      return Promise.resolve(() => {});
    });
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        providePluginCodeStand(),
        { provide: CommandRegistry, useValue: { register: () => () => {} } },
        { provide: DailyService, useValue: { config: () => Promise.resolve({ ...daily }) } },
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
            openPdf,
            openEpub,
          },
        },
        { provide: WorkspacesService, useValue: { resolveLink } },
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
    await enablePlugin(DEMO, MAIN);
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

  it("answers activeLeaf with the leaf of the open note, and null without one", () => {
    const activeLeaf = () => (workspace() as unknown as { activeLeaf: unknown }).activeLeaf;
    expect(activeLeaf()).toBeNull();
    show("a/Note.md");
    expect(activeLeaf()).toBe(workspace().getLeaf());
    active().view.set("settings");
    expect(activeLeaf()).toBeNull();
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
    it("resolves a unique name of the vault, with its folder", async () => {
      await workspace().openLinkText("Home", "");
      expect(openPreview).toHaveBeenLastCalledWith("/v/Home.md", { anchor: null });
      await workspace().openLinkText("Daily/2026-01-02", "Home.md");
      expect(openPreview).toHaveBeenLastCalledWith("/v/Daily/2026-01-02.md", { anchor: null });
      await workspace().openLinkText("Solo", "Home.md");
      expect(openPreview).toHaveBeenLastCalledWith("/v/Only/Solo.md", { anchor: null });
    });

    it("opens nothing for an ambiguous name, as the editor", async () => {
      await workspace().openLinkText("Note", "b/x.md");
      expect(openPreview).not.toHaveBeenCalled();
      expect(openInNewTab).not.toHaveBeenCalled();
    });

    it("asks the workspace first: a link with a root name leads into another root", async () => {
      resolveLink.mockResolvedValue("/other/Note.md");
      await workspace().openLinkText("Other:Note", "Home.md");
      expect(resolveLink).toHaveBeenCalledWith("Other:Note", "/v/Home.md");
      expect(openPreview).toHaveBeenCalledWith("/other/Note.md", { anchor: null });
    });

    it("opens a PDF and a book in the reader, and ignores any other file", async () => {
      await workspace().openLinkText("Doc.pdf", "");
      expect(openPdf).toHaveBeenCalledWith("/v/Doc.pdf");
      await workspace().openLinkText("Book.epub", "");
      expect(openEpub).toHaveBeenCalledWith("/v/Book.epub");
      await workspace().openLinkText("pic.png", "");
      expect(openPreview).not.toHaveBeenCalled();
    });

    it("passes the heading as the anchor and opens a new tab for a new leaf", async () => {
      await workspace().openLinkText("Home#Top", "", true);
      expect(openInNewTab).toHaveBeenCalledWith("/v/Home.md", { anchor: "Top" });
      expect(openPreview).not.toHaveBeenCalled();
    });

    it("jumps to a heading of the source note for a #Heading link", async () => {
      await workspace().openLinkText("#Top", "Home.md");
      expect(openPreview).toHaveBeenCalledWith("/v/Home.md", { anchor: "Top" });
      await workspace().openLinkText("#Top|Title", "Home.md", true);
      expect(openInNewTab).toHaveBeenCalledWith("/v/Home.md", { anchor: "Top" });
      openPreview.mockClear();
      await workspace().openLinkText("#Top", "");
      expect(openPreview).not.toHaveBeenCalled();
    });

    it("passes the highlight of a PDF or book link to the reader", async () => {
      const id = "20261202T101500Z-0a1b2c";
      await workspace().openLinkText(`Doc.pdf#highlight=${id}`, "");
      expect(openPdf).toHaveBeenCalledWith("/v/Doc.pdf", { highlight: id });
      await workspace().openLinkText(`Book.epub#highlight=${id}`, "");
      expect(openEpub).toHaveBeenCalledWith("/v/Book.epub", { highlight: id });
    });

    it("opens nothing for a link that leads nowhere", async () => {
      await workspace().openLinkText("Missing", "Home.md");
      expect(openPreview).not.toHaveBeenCalled();
      expect(openInNewTab).not.toHaveBeenCalled();
    });
  });

  it("fires file-open for a note when the vault learns of it after the tab", () => {
    const opened: (string | null)[] = [];
    workspace().on("file-open", (f: TFile | null) => void opened.push(f?.path ?? null));
    TestBed.tick();
    show("a/Created.md");
    TestBed.tick();
    // Not in the vault yet: no event with null.
    expect(opened).toEqual([]);
    emit([{ path: "a/Created.md", kind: "create" }]);
    return vi.waitFor(() => {
      TestBed.tick();
      expect(opened).toEqual(["a/Created.md"]);
    });
  });

  it("gives Calendar's leaves: the active tab and a new tab", async () => {
    const file = (
      demo().plugin.app as unknown as { vault: { getAbstractFileByPath(p: string): TFile } }
    ).vault.getAbstractFileByPath("Daily/2026-01-02.md");
    await workspace().getUnpinnedLeaf().openFile(file);
    expect(openPreview).toHaveBeenCalledWith("/v/Daily/2026-01-02.md", { anchor: null });
    await workspace().splitActiveLeaf().openFile(file);
    expect(openInNewTab).toHaveBeenCalledWith("/v/Daily/2026-01-02.md", { anchor: null });
  });

  describe("Calendar, unchanged", () => {
    const FIXTURE = "fixtures/plugins/calendar";
    const manifest: unknown = JSON.parse(readFileSync(`${FIXTURE}/manifest.json`, "utf8"));
    const mainJs = readFileSync(`${FIXTURE}/main.js`, "utf8");
    let data: string | null;

    beforeEach(() => {
      vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 0, 15) });
      vi.spyOn(console, "debug").mockImplementation(() => {});
      data = null;
      const others = vi.mocked(invoke).getMockImplementation()!;
      vi.mocked(invoke).mockImplementation((command, args) =>
        command === "plugin_data_load" ? Promise.resolve(data) : others(command, args),
      );
    });

    afterEach(async () => {
      await host.disable("calendar");
      Object.assign(daily, { folder: "", format: "" });
      vi.useRealTimers();
    });

    /** Enables Calendar and returns the element of a day of January 2026. */
    async function dayOf(day: number): Promise<HTMLElement> {
      await enablePlugin(manifest, mainJs);
      const find = () =>
        TestBed.inject(PluginViewRegistry)
          .panels()
          .flatMap((p) => [...p.containerEl.querySelectorAll<HTMLElement>(".day")])
          .find(
            (el) =>
              el.textContent?.trim() === String(day) && !el.classList.contains("adjacent-month"),
          );
      return vi.waitFor(() => {
        const el = find();
        if (!el) throw new Error("no such day");
        return el;
      });
    }

    it("opens the daily note of the day that is clicked", async () => {
      (await dayOf(2)).click();
      await vi.waitFor(() =>
        expect(openPreview).toHaveBeenCalledWith("/v/Daily/2026-01-02.md", { anchor: null }),
      );
    });

    it("asks in its dialog before it creates a missing note, then creates and opens it", async () => {
      daily.folder = "Daily";
      (await dayOf(3)).click();
      const modals = TestBed.inject(PluginModals);
      const dialog = await vi.waitFor(() => {
        const open = modals.open()[0];
        if (!open) throw new Error("no dialog");
        return open.containerEl;
      });
      expect(dialog.textContent).toContain("New Daily Note");
      Array.from(dialog.querySelectorAll("button"))
        .find((button) => button.textContent === "Create")!
        .click();
      await vi.waitFor(() =>
        expect(openPreview).toHaveBeenCalledWith("/v/Daily/2026-01-03.md", { anchor: null }),
      );
      expect(invoke).toHaveBeenCalledWith("create_file", { path: "/v/Daily/2026-01-03.md" });
      expect(modals.open()).toEqual([]);
    });

    it("opens it in a new tab with Ctrl", async () => {
      const day = await dayOf(2);
      const keys = { bubbles: true, ctrlKey: true, metaKey: true };
      day.dispatchEvent(new MouseEvent("click", keys));
      await vi.waitFor(() =>
        expect(openInNewTab).toHaveBeenCalledWith("/v/Daily/2026-01-02.md", { anchor: null }),
      );
    });

    it("still opens it after a plugin that was enabled later is disabled", async () => {
      const day = await dayOf(2);
      await enablePlugin({ ...DEMO, id: "later" }, MAIN);
      await host.disable("later");
      day.click();
      await vi.waitFor(() =>
        expect(openPreview).toHaveBeenCalledWith("/v/Daily/2026-01-02.md", { anchor: null }),
      );
    });

    it("takes the folder and the format of the daily notes of Nixe", async () => {
      Object.assign(daily, { folder: "Journal", format: "DD.MM.YYYY" });
      disk.set("/v/Journal/02.01.2026.md", "");
      // The vault was read before the note was there.
      emit([{ path: "Journal/02.01.2026.md", kind: "create" }]);
      (await dayOf(2)).click();
      await vi.waitFor(() =>
        expect(openPreview).toHaveBeenCalledWith("/v/Journal/02.01.2026.md", { anchor: null }),
      );
    });

    it("creates a missing note in the folder when it does not confirm", async () => {
      Object.assign(daily, { folder: "Daily" });
      data = '{"shouldConfirmBeforeCreate":false}';
      (await dayOf(7)).click();
      await vi.waitFor(() =>
        expect(openPreview).toHaveBeenCalledWith("/v/Daily/2026-01-07.md", { anchor: null }),
      );
      expect(invoke).toHaveBeenCalledWith("create_file", { path: "/v/Daily/2026-01-07.md" });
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
