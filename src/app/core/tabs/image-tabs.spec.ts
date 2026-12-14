// @vitest-environment jsdom
import "@angular/compiler";
import { TestBed } from "@angular/core/testing";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const { invoke } = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn() }));

import { ACTIVE_TAB_PROVIDERS, TabsService } from "./tabs.service";

describe("TabsService", () => {
  let tabs: TabsService;

  beforeAll(() => {
    TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting());
  });

  beforeEach(() => {
    window.matchMedia ??= (() => ({ matches: false, addEventListener: vi.fn() })) as never;
    invoke.mockReset().mockResolvedValue(undefined);
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({ providers: [...ACTIVE_TAB_PROVIDERS] });
    tabs = TestBed.inject(TabsService);
  });

  describe("image tabs", () => {
    const image = "/v/Inbox/a.png";

    it("opens an image in a tab of its own, once", async () => {
      await tabs.openPreview(image);
      const tab = tabs.activeTab();
      expect([tab.view(), tab.image(), tab.doc.path()]).toEqual(["image", image, null]);
      await tabs.openPinned(image);
      await tabs.openInNewTab(image);
      expect(tabs.panes()[0].tabs.filter((t) => t.view() === "image")).toEqual([tab]);
      await tabs.openPinned("/v/Inbox/b.JPG");
      expect(tabs.activeTab().image()).toBe("/v/Inbox/b.JPG");
      expect(invoke.mock.calls.filter(([cmd]) => cmd === "read_text_file")).toEqual([]);
    });

    it("follows a renamed folder", () => {
      const tab = tabs.openImage(image);
      tabs.renameFileTabs("/v/Inbox", "/v/In");
      expect(tab.image()).toBe("/v/In/a.png");
    });

    it("comes back with the layout, also when the file is gone", async () => {
      tabs.openImage("/v/Inbox/gone.png");
      const layout = tabs.snapshot();
      expect(layout.panes[0].tabs.at(-1)).toMatchObject({
        view: "image",
        image: "/v/Inbox/gone.png",
        path: null,
      });
      tabs.reset();
      expect(await tabs.restore(layout)).toBe(true);
      expect(tabs.activeTab().view()).toBe("image");
      expect(tabs.activeTab().image()).toBe("/v/Inbox/gone.png");
    });
  });
});
