// @vitest-environment jsdom
import "@angular/compiler";
import { TestBed } from "@angular/core/testing";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

import { CommandRegistry } from "../commands/command-registry";
import { EditorService } from "../editor/editor.service";
import { DocumentService } from "../file/document.service";
import { ShellService } from "../shell/shell.service";
import { PluginFailures } from "./plugin-failures";
import { enablePlugin, providePluginCodeStand } from "../../../testing/plugin-code";
import { PluginHost } from "./plugin-host";
import { type PluginLeaf, type PluginView, PluginViewRegistry } from "./plugin-views";

function fakeView(overrides: Partial<PluginView> = {}) {
  return {
    containerEl: document.createElement("div"),
    getViewType: () => "cal",
    getDisplayText: () => "Calendar",
    onOpen: vi.fn<() => unknown>(),
    onClose: vi.fn<() => unknown>(),
    ...overrides,
  };
}

beforeAll(() => {
  TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting());
});

describe("PluginViewRegistry", () => {
  let views: PluginViewRegistry;
  const failed = vi.fn();

  beforeEach(() => {
    failed.mockReset();
    TestBed.resetTestingModule();
    views = TestBed.inject(PluginViewRegistry);
  });

  it("opens a view as a panel with its containerEl", async () => {
    const view = fakeView();
    views.register("cal", () => view, failed);
    expect(views.panels()).toEqual([]);

    const leaf = views.createLeaf();
    await leaf.setViewState({ type: "cal" });

    expect(view.onOpen).toHaveBeenCalledTimes(1);
    expect(leaf.view).toBe(view);
    expect(views.panels()).toEqual([
      { id: "plugin-view:cal", label: "Calendar", containerEl: view.containerEl },
    ]);
    expect(views.panelId(leaf)).toBe("plugin-view:cal");
    expect(views.leavesOfType("cal")).toEqual([leaf]);
  });

  it("opens a view at most once per type: a second leaf joins the open one", async () => {
    const create = vi.fn(() => fakeView());
    views.register("cal", create, failed);
    const [first, second] = [views.createLeaf(), views.createLeaf()];
    await Promise.all([
      first.setViewState({ type: "cal" }),
      second.setViewState({ type: "cal" }),
      first.setViewState({ type: "cal" }),
    ]);

    expect(create).toHaveBeenCalledTimes(1);
    expect(second.view).toBe(first.view);
    expect(views.leavesOfType("cal")).toEqual([first]);
    second.detach();
    expect(first.view).toBeNull();
  });

  it("cannot open a second view from the creator", async () => {
    const view = fakeView();
    const create = vi.fn((leaf: PluginLeaf) => {
      void leaf.setViewState({ type: "cal" });
      return view;
    });
    views.register("cal", create, failed);
    await views.createLeaf().setViewState({ type: "cal" });
    expect(create).toHaveBeenCalledTimes(1);
    expect(view.onOpen).toHaveBeenCalledTimes(1);
  });

  describe("closing", () => {
    const closers: [string, (leaf: PluginLeaf, unregister: () => void) => void][] = [
      ["detach", (leaf) => leaf.detach()],
      ["the panel", () => views.closePanel("plugin-view:cal")],
      ["the type", () => views.close("cal")],
      ["unregister", (_leaf, unregister) => unregister()],
      ["an empty view state", (leaf) => void leaf.setViewState({ type: "empty" })],
    ];

    it.each(closers)("by %s runs onClose once and removes the DOM", async (_name, close) => {
      const view = fakeView();
      const unregister = views.register("cal", () => view, failed);
      const leaf = views.createLeaf();
      await leaf.setViewState({ type: "cal" });
      document.body.append(view.containerEl);

      close(leaf, unregister);
      expect(view.containerEl.isConnected).toBe(false);
      expect(leaf.view).toBeNull();
      expect(views.panelId(leaf)).toBeNull();
      expect(views.panels()).toEqual([]);

      leaf.detach();
      unregister();
      expect(view.onClose).toHaveBeenCalledTimes(1);
    });

    it("does not wait for an onOpen that hangs", () => {
      const view = fakeView({ onOpen: () => new Promise(() => {}) });
      const unregister = views.register("cal", () => view, failed);
      void views.createLeaf().setViewState({ type: "cal" });
      unregister();
      expect(view.onClose).toHaveBeenCalledTimes(1);
      expect(views.panels()).toEqual([]);
    });

    it("runs onClose once when onOpen or onClose detaches the leaf", async () => {
      const leaf = views.createLeaf();
      const detach = () => leaf.detach();
      const view = fakeView({ onOpen: detach, onClose: vi.fn(detach) });
      views.register("cal", () => view, failed);
      await leaf.setViewState({ type: "cal" });
      expect(view.onClose).toHaveBeenCalledTimes(1);
      expect(views.panels()).toEqual([]);
    });

    it("opens and closes nothing when the creator detaches its leaf", async () => {
      const view = fakeView();
      views.register(
        "cal",
        (leaf) => {
          leaf.detach();
          return view;
        },
        failed,
      );
      await views.createLeaf().setViewState({ type: "cal" });
      expect(view.onOpen).not.toHaveBeenCalled();
      expect(view.onClose).not.toHaveBeenCalled();
      expect(views.panels()).toEqual([]);
    });

    it("closes the panel once when onClose opens the view again", async () => {
      const onClose = vi.fn<() => unknown>(() => {
        // Bounded, so a regression fails instead of hanging the run.
        if (onClose.mock.calls.length < 5) void views.createLeaf().setViewState({ type: "cal" });
      });
      views.register("cal", () => fakeView({ onClose }), failed);
      await views.createLeaf().setViewState({ type: "cal" });
      views.closePanel("plugin-view:cal");
      expect(onClose).toHaveBeenCalledTimes(1);
      expect(views.panels()).toHaveLength(1);
    });

    it("opens a new view afterwards", async () => {
      const created: ReturnType<typeof fakeView>[] = [];
      views.register(
        "cal",
        () => {
          const view = fakeView();
          created.push(view);
          return view;
        },
        failed,
      );
      const leaf = views.createLeaf();
      await leaf.setViewState({ type: "cal" });
      leaf.detach();
      await leaf.setViewState({ type: "cal" });
      expect(created).toHaveLength(2);
      expect(leaf.view).toBe(created[1]);
      expect(created[1].onClose).not.toHaveBeenCalled();
    });

    it("closes the view of a leaf that changes to another type", async () => {
      const view = fakeView();
      views.register("cal", () => view, failed);
      views.register("other", () => fakeView(), failed);
      const leaf = views.createLeaf();
      await leaf.setViewState({ type: "cal" });
      await leaf.setViewState({ type: "other" });
      expect(view.onClose).toHaveBeenCalledTimes(1);
      expect(views.panels().map((p) => p.id)).toEqual(["plugin-view:other"]);
    });

    it.each([
      [
        "throws",
        () => {
          throw new Error("no");
        },
      ],
      ["rejects", () => Promise.reject(new Error("no"))],
    ])("reports an onClose that %s", async (_name, onClose) => {
      views.register("cal", () => fakeView({ onClose }), failed);
      const leaf = views.createLeaf();
      await leaf.setViewState({ type: "cal" });
      leaf.detach();
      await vi.waitFor(() => expect(failed).toHaveBeenCalledWith(new Error("no")));
      expect(views.panels()).toEqual([]);
    });
  });

  it("closes a view whose onOpen fails", async () => {
    const view = fakeView({ onOpen: () => Promise.reject(new Error("no")) });
    views.register("cal", () => view, failed);
    const leaf = views.createLeaf();
    await expect(leaf.setViewState({ type: "cal" })).rejects.toThrow("no");
    expect(view.onClose).toHaveBeenCalledTimes(1);
    expect(failed).toHaveBeenCalledWith(new Error("no"));
    expect(leaf.view).toBeNull();
    expect(views.panels()).toEqual([]);
  });

  it("rejects an unknown type and a creator that returns no view", async () => {
    const leaf = views.createLeaf();
    await expect(leaf.setViewState({ type: "nope" })).rejects.toThrow("not registered");
    views.register("cal", () => ({}) as PluginView, failed);
    await expect(leaf.setViewState({ type: "cal" })).rejects.toThrow("returned no ItemView");
    expect(views.leavesOfType("cal")).toEqual([]);
  });

  it("refuses a type that is taken", () => {
    const unregister = views.register("cal", () => fakeView(), failed);
    expect(() => views.register("cal", () => fakeView(), failed)).toThrow("already registered");
    unregister();
    expect(() => views.register("cal", () => fakeView(), failed)).not.toThrow();
  });
});

describe("the views of a plugin", () => {
  const DEMO = { id: "demo", name: "Demo", version: "1.0.0" };
  const MAIN = `
const { Plugin, ItemView } = require("obsidian");
class Cal extends ItemView {
  constructor(leaf, log) { super(leaf); this.log = log; }
  getViewType() { return "cal"; }
  getDisplayText() { return "Calendar"; }
  async onOpen() { this.registerEvent(this.app.workspace.on("file-open", () => {})); this.log.push("open"); this.containerEl.children[1].textContent = "December"; }
  async onClose() { this.log.push("close"); if (this.log.fail) throw new Error("close failed"); }
}
module.exports = class extends Plugin {
  onload() {
    const { workspace } = this.app;
    this.registerView("cal", (leaf) => new Cal(leaf, globalThis.viewLog));
    this.addCommand({ id: "open", name: "Open", callback: async () => {
      let leaf = workspace.getLeavesOfType("cal")[0];
      if (!leaf) { leaf = workspace.getRightLeaf(false); await leaf.setViewState({ type: "cal", active: true }); }
      await workspace.revealLeaf(leaf);
    } });
    this.addCommand({ id: "close", name: "Close", callback: () => workspace.detachLeavesOfType("cal") });
  }
};`;
  const show = vi.fn();
  let log: string[] & { fail?: boolean };
  let host: PluginHost;
  let views: PluginViewRegistry;
  const run = (id: string) => TestBed.inject(CommandRegistry).execute(`demo:${id}`);

  beforeEach(async () => {
    show.mockReset();
    log = [];
    vi.stubGlobal("viewLog", log);
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        providePluginCodeStand(),
        { provide: EditorService, useValue: { handle: null } },
        { provide: DocumentService, useValue: { path: () => null } },
        { provide: ShellService, useValue: { show } },
      ],
    });
    host = TestBed.inject(PluginHost);
    views = TestBed.inject(PluginViewRegistry);
    await enablePlugin(DEMO, MAIN);
  });

  it("open, reveal and detach", async () => {
    run("open");
    await vi.waitFor(() => expect(show).toHaveBeenCalledWith("plugin-view:cal"));
    expect(views.panels()[0]).toMatchObject({ label: "Calendar" });
    expect(views.panels()[0].containerEl.textContent).toBe("December");

    run("open");
    await vi.waitFor(() => expect(show).toHaveBeenCalledTimes(2));
    run("close");
    expect(log).toEqual(["open", "close"]);
    expect(views.panels()).toEqual([]);
  });

  it("close and are unregistered when the plugin is disabled", async () => {
    run("open");
    await vi.waitFor(() => expect(show).toHaveBeenCalled());
    await host.disable("demo");
    expect(log).toEqual(["open", "close"]);
    expect(views.panels()).toEqual([]);
    await expect(views.createLeaf().setViewState({ type: "cal" })).rejects.toThrow(
      "not registered",
    );
  });

  it("mark the plugin failed when onClose fails on disable", async () => {
    run("open");
    await vi.waitFor(() => expect(show).toHaveBeenCalled());
    log.fail = true;
    await host.disable("demo");
    await vi.waitFor(() =>
      expect(TestBed.inject(PluginFailures).of("demo")).toContain("close failed"),
    );
    expect(views.panels()).toEqual([]);
  });

  it("can be registered again by a reload", async () => {
    await host.reload(DEMO, "/vault");
    run("open");
    await vi.waitFor(() => expect(views.panels()).toHaveLength(1));
  });
});
