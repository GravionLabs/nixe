// @vitest-environment jsdom
import { signal } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { HxMessageService } from "@gravionlabs/helix-ui";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

import { LinkPasteService } from "../../features/links/link-paste.service";
import { DailyService } from "../daily/daily.service";
import { EditorService } from "../editor/editor.service";
import { DocumentService } from "../file/document.service";
import { SearchService } from "../index/search.service";
import { NewLinkService } from "../links/new-link.service";
import { OutlineService } from "../outline/outline.service";
import { ShellService } from "../shell/shell.service";
import { SwitcherService } from "../switcher/switcher.service";
import { TabsService } from "../tabs/tabs.service";
import { TemplateService } from "../templates/template.service";
import { RecentPickerService } from "../workspace/recent-picker.service";
import { VaultOpsService } from "../workspace/vault-ops.service";
import { WorkspaceService } from "../workspace/workspace.service";
import { PluginFailures } from "./plugin-failures";
import { enablePlugin, providePluginCodeStand } from "../../../testing/plugin-code";
import { PluginHost } from "./plugin-host";

const DEMO = { id: "demo", name: "Demo", version: "1.0.0" };
const hooks = { target: new EventTarget(), calls: [] as string[] };
const demo = globalThis as unknown as {
  viewHooks: typeof hooks;
  demoOpen(): Promise<void>;
  demoClose(): void;
  demoNotice(): { hide(): void };
  demoModal(): { close(): void };
};

/** A plugin whose view registers with every method in `onOpen`. */
const VIEW_PLUGIN = `const o = require("obsidian");
  const { target, calls } = globalThis.viewHooks;
  class V extends o.ItemView {
    getViewType() { return "demo-view"; }
    async onOpen() {
      this.registerDomEvent(target, "ping", () => calls.push("dom"));
      this.registerInterval(4711);
      this.register(() => calls.push("released"));
      this.registerEvent(this.app.vault.on("modify", () => {}));
      this.registerEvent(this.app.workspace.on("file-open", () => {}));
    }
  }
  module.exports = class extends o.Plugin {
    onload() {
      this.registerView("demo-view", (leaf) => new V(leaf));
      const workspace = this.app.workspace;
      globalThis.demoOpen = () => workspace.getRightLeaf(false).setViewState({ type: "demo-view" });
      globalThis.demoClose = () => workspace.detachLeavesOfType("demo-view");
      globalThis.demoNotice = () => new o.Notice("Hi");
      globalThis.demoModal = () => { const m = new o.Modal(this.app); m.open(); return m; };
    }
  };`;

describe("PluginHost: what a view, a notice and a modal leave behind", () => {
  let host: PluginHost;
  const path = signal<string | null>(null);

  const dispatch = () => {
    hooks.calls.length = 0;
    hooks.target.dispatchEvent(new Event("ping"));
    return [...hooks.calls];
  };

  beforeAll(() => {
    TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting());
  });

  beforeEach(async () => {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        providePluginCodeStand(),
        { provide: DocumentService, useValue: { path } },
        {
          provide: DailyService,
          useValue: { config: () => Promise.resolve({ folder: "", format: "", template: "" }) },
        },
        { provide: EditorService, useValue: { handle: { view: () => null } } },
        ...[
          LinkPasteService,
          NewLinkService,
          OutlineService,
          RecentPickerService,
          SearchService,
          ShellService,
          SwitcherService,
          TemplateService,
          VaultOpsService,
        ].map((provide) => ({ provide, useValue: {} })),
        {
          provide: TabsService,
          useValue: { activeTab: () => ({ doc: { path }, view: () => null }), tabsOf: () => [] },
        },
        {
          provide: WorkspaceService,
          useValue: { vaultRoot: signal(null), vaultFiles: signal(null) },
        },
      ],
    });
    host = TestBed.inject(PluginHost);
    hooks.target = new EventTarget();
    hooks.calls.length = 0;
    demo.viewHooks = hooks;
    await enablePlugin(DEMO, VIEW_PLUGIN);
  });

  afterEach(async () => {
    await host.disable("demo");
    vi.restoreAllMocks();
  });

  it("releases what a view registered when the view closes", async () => {
    const cleared = vi.spyOn(globalThis, "clearInterval");
    await demo.demoOpen();
    expect(dispatch()).toEqual(["dom"]);
    hooks.calls.length = 0;
    demo.demoClose();
    expect(hooks.calls).toEqual(["released"]);
    expect(cleared).toHaveBeenCalledWith(4711);
    expect(dispatch()).toEqual([]);
  });

  it("releases what an open view registered when the plugin is disabled", async () => {
    await demo.demoOpen();
    await host.disable("demo");
    expect(dispatch()).toEqual([]);
  });

  it("marks the plugin failed whose view fails to release", async () => {
    await host.disable("demo");
    await enablePlugin(
      DEMO,
      VIEW_PLUGIN.replace(
        "async onOpen() {",
        `async onOpen() { this.register(() => { throw new Error("stuck"); });`,
      ),
    );
    await demo.demoOpen();
    demo.demoClose();
    expect(TestBed.inject(PluginFailures).of("demo")).toBe("stuck");
  });

  it("does not grow when the view is opened and closed ten times", async () => {
    const before = host.registrationCount("demo");
    for (let i = 0; i < 10; i++) {
      await demo.demoOpen();
      demo.demoClose();
    }
    expect(host.registrationCount("demo")).toBe(before);
  });

  it("stays bounded with 100 notices and closes the showing ones on disable", async () => {
    const messages = TestBed.inject(HxMessageService);
    const before = host.registrationCount("demo");
    for (let i = 0; i < 100; i++) demo.demoNotice();
    demo.demoNotice().hide();
    expect(host.registrationCount("demo")).toBe(before);
    expect(messages.messages()).toHaveLength(100);
    await host.disable("demo");
    expect(messages.messages()).toEqual([]);
  });

  it("forgets a closed modal", () => {
    const before = host.registrationCount("demo");
    for (let i = 0; i < 100; i++) demo.demoModal().close();
    expect(host.registrationCount("demo")).toBe(before);
  });
});
