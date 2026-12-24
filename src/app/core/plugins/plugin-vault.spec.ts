// @vitest-environment jsdom
import { signal } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn() }));

import { EditorService } from "../editor/editor.service";
import type { VaultChange } from "../file/backend";
import { DocumentService } from "../file/document.service";
import { IndexService } from "../index/index.service";
import { CommandRegistry } from "../commands/command-registry";
import { ShellService } from "../shell/shell.service";
import { TabsService } from "../tabs/tabs.service";
import { VaultOpsService } from "../workspace/vault-ops.service";
import { WorkspaceService } from "../workspace/workspace.service";
import { enablePlugin, providePluginCodeStand } from "../../../testing/plugin-code";
import type { PluginHost } from "./plugin-host";
import type { ObsidianMetadataCache, ObsidianVault } from "./plugin-vault";
import { TFile, type TFolder } from "./vault-files";

const DEMO = { id: "demo", name: "Demo", version: "1.0.0" };
/** A plugin that hands itself and the module to the test. */
const MAIN = `const o = require("obsidian");
  module.exports = class extends o.Plugin { onload() { globalThis.demo = { plugin: this, o }; } };`;

interface App {
  vault: ObsidianVault;
  metadataCache: ObsidianMetadataCache;
  workspace: { getActiveViewOfType(type: unknown): { file: { path: string } } | null };
}
interface Demo {
  plugin: { app: App; registerEvent(ref: unknown): void };
  o: Record<string, unknown>;
}

describe("plugin vault and metadata cache", () => {
  const disk = new Map<string, string>();
  const vaultRoot = signal<string | null>("/v");
  const open = signal<string | null>(null);
  const trash = vi.fn<(path: string) => Promise<null>>();
  const relocate = vi.fn<(from: string, to: string) => Promise<boolean>>();
  let tabs: unknown[] = [];
  let host: PluginHost;
  let emit: (changes: VaultChange[]) => void;

  const demo = () => (globalThis as unknown as { demo: Demo }).demo;
  const vault = () => demo().plugin.app.vault;
  const cache = () => demo().plugin.app.metadataCache;
  const file = (path: string) => vault().getAbstractFileByPath(path) as TFile;
  const called = (command: string) =>
    vi.mocked(invoke).mock.calls.filter(([name]) => name === command).length;
  /** Lets pending reads and batches of changes end. */
  const settle = async () => {
    for (let i = 0; i < 60; i++) await Promise.resolve();
  };
  /** Records the vault and cache events as `name path`. */
  const record = () => {
    const seen: string[] = [];
    for (const name of ["create", "modify", "delete", "rename"])
      vault().on(name, (f: TFile, old?: string) => {
        seen.push([name, f.path, ...(old ? [`from ${old}`] : [])].join(" "));
      });
    cache().on("changed", (f: TFile) => {
      seen.push(`changed ${f.path}`);
    });
    return seen;
  };

  beforeAll(() => {
    TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting());
  });

  beforeEach(async () => {
    vi.spyOn(console, "info").mockImplementation(() => {});
    disk.clear();
    for (const [path, text] of [
      ["Home.md", "---\ntitle: T\n---\n# Home\n[[Note]] #tag\n"],
      ["a/Note.md", "# A"],
      ["b/Note.md", "# B"],
      ["b/c/Deep.md", "# Deep"],
      ["b/pic.png", ""],
      [".nixe/config.md", "secret"],
    ])
      disk.set(`/v/${path}`, text!);
    disk.set("/out.md", "outside");
    vaultRoot.set("/v");
    open.set(null);
    tabs = [];
    trash.mockReset().mockImplementation((path) => {
      for (const p of Array.from(disk.keys()))
        if (p === path || p.startsWith(`${path}/`)) disk.delete(p);
      return Promise.resolve(null);
    });
    relocate.mockReset().mockImplementation((from, to) => {
      for (const [p, text] of Array.from(disk))
        if (p === from || p.startsWith(`${from}/`)) {
          disk.delete(p);
          disk.set(to + p.slice(from.length), text);
        }
      return Promise.resolve(true);
    });
    vi.mocked(invoke).mockReset();
    // The refusals are those of the core.
    vi.mocked(invoke).mockImplementation((command: string, args?: unknown) => {
      const a = (args ?? {}) as { path: string; expected: string; content: string };
      const text = disk.get(a.path);
      switch (command) {
        case "read_vault_file":
          if (!a.path.startsWith(`${vaultRoot()}/`))
            return Promise.reject(new Error("outside the vault"));
          return text === undefined ? Promise.reject(new Error("missing")) : Promise.resolve(text);
        case "read_text_file":
          return text === undefined ? Promise.reject(new Error("missing")) : Promise.resolve(text);
        case "create_file":
          if (text !== undefined) return Promise.reject(new Error("already exists"));
          disk.set(a.path, "");
          return Promise.resolve();
        case "replace_text_file":
          if (text !== a.expected) return Promise.reject(new Error("changed on disk"));
          disk.set(a.path, a.content);
          return Promise.resolve();
        case "is_dir":
          return Promise.resolve([...disk.keys()].some((p) => p.startsWith(`${a.path}/`)));
        case "index_status":
          return Promise.resolve({ state: "ready", done: 0, total: 0, notes: 0, error: null });
        default:
          return Promise.resolve();
      }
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
        ...[CommandRegistry, ShellService].map((provide) => ({ provide, useValue: {} })),
        { provide: EditorService, useValue: { handle: null } },
        { provide: DocumentService, useValue: { path: open } },
        { provide: TabsService, useValue: { tabsOf: () => tabs } },
        { provide: VaultOpsService, useValue: { trash, relocate } },
        {
          provide: WorkspaceService,
          useValue: {
            vaultRoot,
            vaultFiles: () =>
              [...disk.keys()]
                .filter((p) => p.startsWith(`${vaultRoot()}/`))
                .map((p) => p.slice(vaultRoot()!.length + 1)),
          },
        },
      ],
    });
    await TestBed.inject(IndexService).init();
    host = await enablePlugin(DEMO, MAIN);
    TestBed.tick();
    await settle();
  });

  afterEach(async () => {
    await host.disable("demo");
    delete (globalThis as { demo?: unknown }).demo;
    vi.restoreAllMocks();
  });

  describe("files", () => {
    it("lists the notes and not what is hidden", () => {
      expect(
        vault()
          .getMarkdownFiles()
          .map((f) => f.path),
      ).toEqual(["Home.md", "a/Note.md", "b/Note.md", "b/c/Deep.md"]);
    });

    it("answers files and folders with the classes of the module", () => {
      const pic = file("b/pic.png");
      expect(pic).toBeInstanceOf(demo().o["TFile"]);
      expect([pic.name, pic.basename, pic.extension]).toEqual(["pic.png", "pic", "png"]);
      const folder = vault().getAbstractFileByPath("b") as TFolder;
      expect(folder).toBeInstanceOf(demo().o["TFolder"]);
      expect(pic.parent).toBe(folder);
      expect(folder.children.map((c) => c.name).sort()).toEqual(["Note.md", "c", "pic.png"]);
      const root = vault().getAbstractFileByPath("/") as TFolder;
      expect(root.isRoot()).toBe(true);
      expect(folder.parent).toBe(root);
      expect(file("Home.md")).toBe(file("Home.md"));
    });

    it.each(["missing.md", "", "../out.md", "/out.md", ".nixe/config.md"])(
      "answers null for %j",
      (path) => {
        expect(vault().getAbstractFileByPath(path)).toBeNull();
      },
    );

    it("gives the open note as a file of the vault", () => {
      const view = () =>
        demo().plugin.app.workspace.getActiveViewOfType(demo().o["MarkdownView"])?.file;
      open.set("/v/a/Note.md");
      expect(view()).toBe(file("a/Note.md"));
      open.set("/out.md");
      expect(view()).toEqual({ path: "/out.md" });
    });

    it("starts over with another vault", async () => {
      const before = file("Home.md");
      disk.set("/w/Other.md", "# O");
      vaultRoot.set("/w");
      expect(vault().getMarkdownFiles()).toHaveLength(1);
      await settle();
      expect(cache().getFileCache(file("Other.md"))?.headings).toHaveLength(1);
      expect(cache().getFileCache(before)).toBeNull();
      vaultRoot.set(null);
      expect(vault().getMarkdownFiles()).toEqual([]);
      await expect(vault().read(before)).rejects.toThrow("No vault is open");
    });
  });

  describe("reading and writing", () => {
    it("reads and modifies a note and sees the change events", async () => {
      const seen = record();
      const note = file("a/Note.md");
      expect(await vault().read(note)).toBe("# A");
      expect(await vault().cachedRead(note)).toBe("# A");
      await vault().modify(note, "# Changed");
      expect(disk.get("/v/a/Note.md")).toBe("# Changed");
      // The watcher of the core reports every change of the disk.
      emit([{ path: "a/Note.md", kind: "modify" }]);
      await settle();
      expect(seen).toEqual(["modify a/Note.md", "changed a/Note.md"]);
      expect(cache().getFileCache(note)?.headings?.[0]?.heading).toBe("Changed");
    });

    it("modifies a note with an open editor in its buffer", async () => {
      let text = "# A, unsaved";
      tabs = [
        {
          editor: {
            settling: null,
            handle: {
              holdsNote: () => true,
              dirty: () => true,
              editText: (apply: (t: string) => string) => {
                text = apply(text);
                return Promise.resolve();
              },
            },
          },
        },
      ];
      await vault().modify(file("a/Note.md"), "new");
      expect(text).toBe("new");
      expect(called("replace_text_file")).toBe(0);
    });

    it("creates a note once, with one event", async () => {
      const seen = record();
      const created = await vault().create("a/New.md", "# New");
      expect(disk.get("/v/a/New.md")).toBe("# New");
      expect(created).toBe(file("a/New.md"));
      emit([{ path: "a/New.md", kind: "create" }]);
      await settle();
      expect(seen.filter((s) => s.startsWith("create"))).toEqual(["create a/New.md"]);
      expect(cache().getFileCache(created)?.headings?.[0]?.heading).toBe("New");
      await expect(vault().create("a/New.md", "again")).rejects.toThrow("already exists");
      expect(disk.get("/v/a/New.md")).toBe("# New");
    });

    it.each([
      ["a file that is no note", "x.js", "text", "Not a note file"],
      ["a text that is no string", "x.md", undefined, "must be a string"],
    ])("creates nothing for %s", async (_, path, data, error) => {
      await expect(vault().create(path, data as string)).rejects.toThrow(error);
      expect(called("create_file")).toBe(0);
    });

    it("deletes to the trash", async () => {
      const seen = record();
      await vault().delete(file("a/Note.md"));
      expect(trash).toHaveBeenCalledWith("/v/a/Note.md");
      expect(file("a/Note.md")).toBeNull();
      emit([{ path: "a/Note.md", kind: "remove" }]);
      await settle();
      expect(seen).toEqual(["delete a/Note.md"]);
    });

    it("renames a file, which stays the same object", async () => {
      const seen = record();
      const note = file("a/Note.md");
      await vault().rename(note, "b/Moved.md");
      expect(relocate).toHaveBeenCalledWith("/v/a/Note.md", "/v/b/Moved.md", expect.anything());
      expect(note.path).toBe("b/Moved.md");
      expect(note.basename).toBe("Moved");
      expect(note.parent?.path).toBe("b");
      expect(file("b/Moved.md")).toBe(note);
      expect(file("a/Note.md")).toBeNull();
      emit([{ path: "b/Moved.md", from: "a/Note.md", kind: "rename" }]);
      await settle();
      expect(seen.filter((s) => s.startsWith("rename"))).toEqual([
        "rename b/Moved.md from a/Note.md",
      ]);
      expect(seen.some((s) => s.startsWith("create") || s.startsWith("delete"))).toBe(false);
    });

    it("renames a folder with everything in it", async () => {
      const deep = file("b/c/Deep.md");
      const seen = record();
      await vault().rename(vault().getAbstractFileByPath("b")!, "z");
      expect(deep.path).toBe("z/c/Deep.md");
      expect(file("z/c/Deep.md")).toBe(deep);
      expect(vault().getAbstractFileByPath("b/c")).toBeNull();
      expect(seen).toContain("rename z/c/Deep.md from b/c/Deep.md");
    });

    it("rejects when the user declines the rename", async () => {
      relocate.mockResolvedValue(false);
      const note = file("a/Note.md");
      await expect(vault().rename(note, "x.md")).rejects.toThrow("Not renamed");
      expect(note.path).toBe("a/Note.md");
    });
  });

  describe("paths outside the vault", () => {
    const OUTSIDE = [
      "../out.md",
      "a/../../out.md",
      "..\\out.md",
      "/out.md",
      "//host/out.md",
      "C:\\out.md",
      "C:out.md",
      "/",
      "",
      ".git/hooks/x.md",
      "a/.hidden.md",
      ".nixe/config.md",
    ];

    it.each(OUTSIDE)("refuses %j", async (path) => {
      const before = new Map(disk);
      const calls = vi.mocked(invoke).mock.calls.length;
      const bad = new TFile(path);
      const good = file("Home.md");
      for (const attempt of [
        () => vault().read(bad),
        () => vault().cachedRead(bad),
        () => vault().modify(bad, "x"),
        () => vault().create(path, "x"),
        () => vault().delete(bad),
        () => vault().rename(bad, "x.md"),
        () => vault().rename(good, path),
      ])
        await expect(attempt()).rejects.toThrow("Not a path of the vault");
      // Nothing reaches the core.
      expect(vi.mocked(invoke).mock.calls).toHaveLength(calls);
      expect(trash).not.toHaveBeenCalled();
      expect(relocate).not.toHaveBeenCalled();
      expect(disk).toEqual(before);
      expect(cache().getFileCache(bad)).toBeNull();
    });

    it("writes nothing when the core refuses a link out of the vault", async () => {
      vi.mocked(invoke).mockImplementation((command: string) =>
        command === "read_vault_file"
          ? Promise.reject(new Error("outside the vault"))
          : Promise.resolve(),
      );
      await expect(vault().modify(new TFile("link/out.md"), "x")).rejects.toThrow("outside");
      expect(called("replace_text_file")).toBe(0);
    });

    it.each([undefined, null, {}, 5])("refuses %j as a file", async (bad) => {
      await expect(vault().read(bad as unknown as TFile)).rejects.toThrow("Not a path");
      await expect(vault().delete(bad as unknown as TFile)).rejects.toThrow("Not a path");
    });
  });

  describe("changes of the disk", () => {
    const change = async (...changes: VaultChange[]) => {
      emit(changes);
      await settle();
    };

    it("follows files that come, go and move", async () => {
      const seen = record();
      disk.set("/v/n/New.md", "# N");
      await change({ path: "n/New.md", kind: "create" });
      const note = file("n/New.md");
      expect(cache().getFileCache(note)?.headings).toHaveLength(1);
      await relocate("/v/n/New.md", "/v/b/New.md");
      await change({ path: "b/New.md", from: "n/New.md", kind: "rename" });
      expect(note.path).toBe("b/New.md");
      await trash("/v/b/New.md");
      await change({ path: "b/New.md", kind: "remove" });
      expect(seen).toEqual([
        "create n",
        "create n/New.md",
        "changed n/New.md",
        "rename b/New.md from n/New.md",
        "changed b/New.md",
        "delete n",
        "delete b/New.md",
      ]);
    });

    it("drops a folder that went with its files", async () => {
      await trash("/v/a");
      await change({ path: "a/Note.md", kind: "remove" });
      expect(vault().getAbstractFileByPath("a")).toBeNull();
    });

    it("leaves out what is hidden", async () => {
      const seen = record();
      await change({ path: ".nixe/x.md", kind: "create" }, { path: ".nixe/x.md", kind: "modify" });
      expect(seen).toEqual([]);
    });

    it("goes on when a handler fails", async () => {
      const error = vi.spyOn(console, "error").mockImplementation(() => {});
      vault().on("modify", () => {
        throw new Error("sync");
      });
      vault().on("modify", () => Promise.reject(new Error("async")));
      const seen = record();
      await change({ path: "Home.md", kind: "modify" });
      expect(seen).toContain("modify Home.md");
      expect(error).toHaveBeenCalledTimes(2);
    });

    it("stops the events with offref, and on disable", async () => {
      const seen: string[] = [];
      const log = (name: string) => () => void seen.push(name);
      vault().offref(vault().on("modify", log("off")));
      demo().plugin.registerEvent(vault().on("modify", log("registered")));
      vault().on("modify", log("plain"));
      await change({ path: "Home.md", kind: "modify" });
      expect(seen).toEqual(["registered", "plain"]);
      await host.disable("demo");
      const reads = called("read_vault_file");
      await change({ path: "Home.md", kind: "modify" });
      expect(seen).toHaveLength(2);
      expect(called("read_vault_file")).toBe(reads);
    });
  });

  describe("metadata", () => {
    it("has the headings, links, tags and frontmatter of every note", () => {
      const meta = cache().getFileCache(file("Home.md"));
      expect(meta?.headings?.map((h) => [h.heading, h.level])).toEqual([["Home", 1]]);
      expect(meta?.links?.map((l) => l.link)).toEqual(["Note"]);
      expect(meta?.tags?.map((t) => t.tag)).toEqual(["#tag"]);
      expect(meta?.frontmatter).toEqual({ title: "T" });
      for (const f of vault().getMarkdownFiles()) expect(cache().getFileCache(f)).not.toBeNull();
      expect(cache().getFileCache(file("b/pic.png"))).toBeNull();
    });

    it("tells when a note it was asked for is read", async () => {
      await host.reload(DEMO, "/vault");
      const seen = record();
      expect(cache().getFileCache(file("Home.md"))).toBeNull();
      await settle();
      expect(seen).toEqual(["changed Home.md"]);
      expect(cache().getFileCache(file("Home.md"))).not.toBeNull();
    });

    it("passes the file, its text and its metadata to changed", async () => {
      const args: unknown[][] = [];
      cache().on("changed", (...a: unknown[]) => void args.push(a));
      disk.set("/v/Home.md", "# X");
      emit([{ path: "Home.md", kind: "modify" }]);
      await settle();
      const home = file("Home.md");
      expect(args).toEqual([[home, "# X", cache().getFileCache(home)]]);
    });

    it.each([
      ["Home", "a/Note.md", "Home.md"],
      ["Home.md#Top", "a/Note.md", "Home.md"],
      ["Note", "a/Note.md", "a/Note.md"],
      ["Note", "b/c/Deep.md", "a/Note.md"],
      ["b/Note", "Home.md", "b/Note.md"],
      ["../Note", "b/c/Deep.md", "b/Note.md"],
      ["./c/Deep.md", "b/Note.md", "b/c/Deep.md"],
      ["deep", "Home.md", "b/c/Deep.md"],
      ["pic.png", "Home.md", "b/pic.png"],
      ["#Top", "b/Note.md", "b/Note.md"],
      ["missing", "Home.md", undefined],
      ["../../out", "a/Note.md", undefined],
    ])("resolves %s in %s", (link, source, dest) => {
      expect(cache().getFirstLinkpathDest(link, source)?.path).toBe(dest);
    });

    it("follows a file that was created, renamed or deleted", async () => {
      const dest = (link: string) => cache().getFirstLinkpathDest(link, "Home.md")?.path;
      expect(dest("New")).toBeUndefined();
      disk.set("/v/b/New.md", "");
      emit([{ path: "b/New.md", kind: "create" }]);
      await settle();
      expect(dest("New")).toBe("b/New.md");
      emit([{ path: "b/Other.md", kind: "rename", from: "b/New.md" }]);
      await settle();
      expect(dest("New")).toBeUndefined();
      expect(dest("Other")).toBe("b/Other.md");
      emit([{ path: "b/Other.md", kind: "remove" }]);
      await settle();
      expect(dest("Other")).toBeUndefined();
    });
  });

  it("reports the members that are not mapped", () => {
    void (vault() as unknown as { adapter: unknown }).adapter;
    void (cache() as unknown as { resolvedLinks: unknown }).resolvedLinks;
    expect(host.unmapped("demo")).toEqual(["app.metadataCache.resolvedLinks", "app.vault.adapter"]);
  });

  describe("processFrontMatter", () => {
    type Fn = (fm: Record<string, unknown>) => void;
    const NOTE = "---\nb: 1 # one\na: [x, y]\nc: 'z'\n---\n# Body\n\n---\n";
    const process = async (fn: Fn, note = NOTE) => {
      disk.set("/v/Home.md", note);
      const { fileManager } = demo().plugin.app as unknown as {
        fileManager: { processFrontMatter(f: TFile, fn: Fn): Promise<void> };
      };
      await fileManager.processFrontMatter(file("Home.md"), fn);
      return disk.get("/v/Home.md");
    };

    it("adds a key after the others", async () => {
      expect(await process((fm) => (fm["number headings"] = "auto"))).toBe(
        NOTE.replace("c: 'z'\n", "c: 'z'\nnumber headings: auto\n"),
      );
    });

    it("changes a key, also a value changed in place, and keeps the rest", async () => {
      expect(
        await process((fm) => {
          fm["b"] = 2;
          (fm["a"] as string[]).push("w");
        }),
      ).toBe(NOTE.replace("b: 1", "b: 2").replace("[x, y]", "[x, y, w]"));
    });

    it("removes a key", async () => {
      expect(await process((fm) => delete fm["a"])).toBe(NOTE.replace("a: [x, y]\n", ""));
    });

    it("gives a note without front matter one", async () => {
      expect(await process((fm) => (fm["k"] = "v"), "# Body\n")).toBe("---\nk: v\n---\n# Body\n");
    });

    it("writes nothing when nothing changes", async () => {
      expect(await process(() => {})).toBe(NOTE);
      expect(called("replace_text_file")).toBe(0);
    });

    it("writes nothing and rejects when fn throws", async () => {
      await expect(
        process((fm) => {
          fm["b"] = 2;
          throw new Error("no");
        }),
      ).rejects.toThrow("no");
      expect(disk.get("/v/Home.md")).toBe(NOTE);
    });

    it("writes nothing into front matter that is no valid YAML", async () => {
      const broken = "---\na: [\n---\n";
      await expect(process((fm) => (fm["k"] = 1), broken)).rejects.toThrow(/flow|\]/i);
      expect(disk.get("/v/Home.md")).toBe(broken);
    });
  });
});
