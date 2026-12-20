// @vitest-environment jsdom
import "@angular/compiler";
import { TestBed } from "@angular/core/testing";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const { invoke } = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn() }));

import { ACTIVE_TAB_PROVIDERS, TabsService } from "./tabs.service";

const FILES: Record<string, string> = { "/o/x.md": "# X", "/v/a.md": "# A" };

/** Like the core: outside the vault only the folder of the watched note may be written. */
function core(): (cmd: string, args: { path: string }) => Promise<unknown> {
  let watched = "";
  return async (cmd, args) => {
    if (cmd === "watch_file") watched = args.path;
    if (cmd === "write_text_file") {
      const folder = watched.slice(0, watched.lastIndexOf("/") + 1);
      if (!args.path.startsWith("/v/") && !args.path.startsWith(folder))
        throw "not allowed to write";
    }
    if (cmd === "read_text_file") return FILES[args.path];
    if (cmd === "path_exists") return args.path in FILES;
    if (cmd === "find_wiki_root") return "/v";
    if (cmd === "is_utf8_file") return true;
    return undefined;
  };
}

describe("TabsService: leaving a note outside the vault with unsaved edits (#1597)", () => {
  let tabs: TabsService;

  beforeAll(() => {
    TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting());
  });

  beforeEach(async () => {
    window.matchMedia ??= (() => ({ matches: false, addEventListener: vi.fn() })) as never;
    invoke.mockReset().mockImplementation(core());
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({ providers: [...ACTIVE_TAB_PROVIDERS] });
    tabs = TestBed.inject(TabsService);
    await tabs.activeTab().doc.open("/o/x.md");
    await tabs.openInNewTab("/v/a.md");
    // The note outside the vault is shown and watched.
    tabs.cycle(1);
  });

  /** An editor with typed text: `flush` writes it to `path` once `release` lets the write start. */
  function typeInto(path: string) {
    let release!: () => void;
    const started = new Promise<void>((resolve) => (release = resolve));
    let saved!: Promise<unknown>;
    const flush = vi.fn(async () => {
      await started;
      saved = invoke("write_text_file", { path, content: "typed" });
      await saved;
    });
    tabs.activeTab().editor.handle = { flush, topLine: () => 1, blocked: () => false };
    return { release, saved: () => saved };
  }
  const order = () =>
    invoke.mock.calls
      .map(([cmd]) => cmd as string)
      .filter((cmd) => cmd === "write_text_file" || cmd === "watch_file");

  it("writes the edits before a tab switch moves the watch to a vault note", async () => {
    const editor = typeInto("/o/x.md");
    invoke.mockClear();
    tabs.cycle(1);
    expect(order()).toEqual([]);
    editor.release();
    await vi.waitFor(() => expect(order()).toEqual(["write_text_file", "watch_file"]));
    await expect(editor.saved()).resolves.toBeUndefined();
    expect(invoke).toHaveBeenCalledWith("watch_file", { path: "/v/a.md" });
  });

  it("still moves the watch when the save fails", async () => {
    const editor = typeInto("/elsewhere/y.md");
    invoke.mockClear();
    tabs.cycle(1);
    editor.release();
    await vi.waitFor(() => expect(order()).toEqual(["write_text_file", "watch_file"]));
    await expect(editor.saved()).rejects.toBe("not allowed to write");
  });

  it("keeps the order of several switches while a save is under way", async () => {
    const editor = typeInto("/o/x.md");
    invoke.mockClear();
    tabs.cycle(1);
    tabs.cycle(1);
    editor.release();
    await vi.waitFor(() =>
      expect(order()).toEqual(["write_text_file", "watch_file", "watch_file"]),
    );
    const watched = invoke.mock.calls.filter(([cmd]) => cmd === "watch_file");
    expect(watched.map(([, args]) => args.path)).toEqual(["/v/a.md", "/o/x.md"]);
  });

  it("moves the watch at once when the left tab has no editor", () => {
    invoke.mockClear();
    tabs.cycle(1);
    expect(order()).toEqual(["watch_file"]);
  });
});
