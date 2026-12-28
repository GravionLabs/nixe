// @vitest-environment jsdom
import "@angular/compiler";
import { TestBed } from "@angular/core/testing";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn() }));

import { fakeBackend } from "../../../testing/fake-backend";
import type { FakeBackend } from "../../../testing/fake-backend";
import { backend } from "../file/backend";
import { ACTIVE_TAB_PROVIDERS, TabsService } from "./tabs.service";

const FILES: Record<string, string> = { "/o/x.md": "# X", "/v/a.md": "# A" };

/** The commands the tests order: the writes and the moves of the watch, as they happen. */
let order: string[];

describe("TabsService: leaving a note outside the vault with unsaved edits (#1597)", () => {
  let tabs: TabsService;
  let fake: FakeBackend;

  /** Like the core: outside the vault only the folder of the watched note may be written. */
  function core(): void {
    let watched = "";
    fake = fakeBackend({ findWikiRoot: async () => "/v", isUtf8File: async () => true });
    const files = fake.useFiles(FILES);
    fake.answer({
      watchFile: async (path) => {
        order.push("watchFile");
        watched = path;
      },
      writeTextFile: async (path, content) => {
        order.push("writeTextFile");
        const folder = watched.slice(0, watched.lastIndexOf("/") + 1);
        if (!path.startsWith("/v/") && !path.startsWith(folder)) throw "not allowed to write";
        files.set(path, content);
      },
    });
  }

  beforeAll(() => {
    TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting());
  });

  beforeEach(async () => {
    window.matchMedia ??= (() => ({ matches: false, addEventListener: vi.fn() })) as never;
    order = [];
    core();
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
      saved = backend.writeTextFile(path, "typed");
      await saved;
    });
    tabs.activeTab().editor.handle = { flush, topLine: () => 1, blocked: () => false };
    return { release, saved: () => saved };
  }
  afterEach(() => fake.verify());

  it("writes the edits before a tab switch moves the watch to a vault note", async () => {
    const editor = typeInto("/o/x.md");
    order = [];
    tabs.cycle(1);
    expect(order).toEqual([]);
    editor.release();
    await vi.waitFor(() => expect(order).toEqual(["writeTextFile", "watchFile"]));
    await expect(editor.saved()).resolves.toBeUndefined();
    expect(backend.watchFile).toHaveBeenLastCalledWith("/v/a.md");
  });

  it("still moves the watch when the save fails", async () => {
    const editor = typeInto("/elsewhere/y.md");
    order = [];
    tabs.cycle(1);
    editor.release();
    await vi.waitFor(() => expect(order).toEqual(["writeTextFile", "watchFile"]));
    await expect(editor.saved()).rejects.toBe("not allowed to write");
  });

  it("keeps the order of several switches while a save is under way", async () => {
    const editor = typeInto("/o/x.md");
    order = [];
    tabs.cycle(1);
    tabs.cycle(1);
    editor.release();
    await vi.waitFor(() => expect(order).toEqual(["writeTextFile", "watchFile", "watchFile"]));
    const watched = vi.mocked(backend.watchFile).mock.calls.slice(-2);
    expect(watched.map(([path]) => path)).toEqual(["/v/a.md", "/o/x.md"]);
  });

  it("moves the watch at once when the left tab has no editor", () => {
    order = [];
    tabs.cycle(1);
    expect(order).toEqual(["watchFile"]);
  });
});
