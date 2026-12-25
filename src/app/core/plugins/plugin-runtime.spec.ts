// @vitest-environment jsdom
import "@angular/compiler";
import { readFileSync } from "node:fs";

import { signal } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { HxConfirmationService } from "@gravionlabs/helix-ui";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));

import { pluginCodeStand, providePluginCodeStand } from "../../../testing/plugin-code";
import { LinkPasteService } from "../../features/links/link-paste.service";
import { CommandRegistry } from "../commands/command-registry";
import { DailyService } from "../daily/daily.service";
import { EditorService } from "../editor/editor.service";
import type { PluginFolder } from "../file/backend";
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
import { PluginRuntime } from "./plugin-runtime";
import { PluginState } from "./plugin-state";

const FIXTURE = "fixtures/plugins/number-headings-obsidian";
const manifest = readFileSync(`${FIXTURE}/manifest.json`, "utf8");
const mainJs = readFileSync(`${FIXTURE}/main.js`, "utf8");
const ID = "number-headings-obsidian";

/** A `main.js` whose plugin runs `onload` and `onunload`. */
const plugin = (onload: string, onunload = "") =>
  `const o = require("obsidian"); module.exports = class extends o.Plugin { async onload() { ${onload} } async onunload() { ${onunload} } };`;

const folder = (id: string, over: Partial<PluginFolder> = {}): PluginFolder => ({
  id,
  manifest: id === ID ? manifest : JSON.stringify({ id, name: id, version: "1.0.0" }),
  fault: null,
  sha256: "sha-1",
  enabled: true,
  changed: false,
  ...over,
});

const vaultRoot = signal<string | null>(null);
/** The fake core: the plugin folders of each vault. */
let vaults: Record<string, PluginFolder[]>;
/** The vault the fake core has open when it is ahead of the workspace; else null. */
let coreAhead: string | null;
/** The data the fake core wrote: the vault it went to and the text. */
let written: [string, string][];

const commands = () =>
  TestBed.inject(CommandRegistry)
    .all()
    .map((c) => c.id)
    .filter((id) => id.includes(":"))
    .sort();
const calls = (name: string) => invoke.mock.calls.filter(([command]) => command === name);

function open(vault: string | null): void {
  vaultRoot.set(vault);
  TestBed.tick();
}

/** Starts the runtime as the app does, then opens the vault `/a`. */
function start(): { runtime: PluginRuntime; state: PluginState } {
  const runtime = TestBed.inject(PluginRuntime);
  open("/a");
  return { runtime, state: TestBed.inject(PluginState) };
}

/** Lets the effects and what they started run. */
async function settle(): Promise<void> {
  for (let i = 0; i < 5; i++) {
    TestBed.tick();
    await vi.advanceTimersByTimeAsync(0);
  }
}

async function until(check: () => void): Promise<void> {
  await vi.waitFor(() => {
    TestBed.tick();
    check();
  });
}

describe("PluginRuntime", () => {
  beforeAll(() => TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting()));

  beforeEach(() => {
    // Number Headings starts an interval in onload.
    vi.useFakeTimers();
    vi.spyOn(console, "info").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vaultRoot.set(null);
    vaults = { "/a": [folder(ID)], "/b": [] };
    coreAhead = null;
    written = [];
    invoke.mockReset().mockImplementation(async (command: string, args?: unknown) => {
      const vault = vaultRoot() ?? "";
      if (command === "plugins_list")
        return { vault: `key:${vault}`, plugins: (vaults[vault] ?? []).map((f) => ({ ...f })) };
      if (command === "plugin_data_save" || command === "plugin_data_load") {
        const { vault: expected, text } = args as { vault: string; text?: string };
        const open = coreAhead ?? vault;
        if (expected !== `key:${open}`) throw new Error("another vault is open");
        if (text !== undefined) written.push([open, text]);
      }
      if (command === "plugin_set_enabled") {
        const { id, enabled } = args as { id: string; enabled: boolean };
        vaults[vault] = vaults[vault].map((f) => (f.id === id ? { ...f, enabled } : f));
      }
      return null;
    });
    TestBed.resetTestingModule();
    const path = signal<string | null>(null);
    TestBed.configureTestingModule({
      providers: [
        providePluginCodeStand(),
        { provide: HxConfirmationService, useValue: { confirmAsync: async () => true } },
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
        { provide: WorkspaceService, useValue: { vaultRoot, vaultFiles: signal(null) } },
      ],
    });
    pluginCodeStand().set(ID, mainJs);
  });

  afterEach(async () => {
    open(null);
    await settle();
    vi.useRealTimers();
    vi.restoreAllMocks();
    delete (navigator as { userAgentData?: unknown }).userAgentData;
    delete document.documentElement.dataset["platform"];
  });

  it("registers the commands of an enabled plugin when the vault opens", async () => {
    start();
    await until(() => expect(commands()).toHaveLength(4));
    expect(commands().every((id) => id.startsWith(`${ID}:`))).toBe(true);
  });

  it("runs only the plugins that are enabled", async () => {
    vaults["/a"] = [folder(ID, { enabled: false })];
    const { state } = start();
    await until(() => expect(state.plugins()).toHaveLength(1));
    await settle();
    expect(pluginCodeStand().loaded).toEqual([]);
  });

  it("removes the commands when a plugin is disabled and adds them when it is enabled", async () => {
    const { state } = start();
    await until(() => expect(commands()).toHaveLength(4));
    await state.setEnabled(ID, false);
    await until(() => expect(commands()).toEqual([]));
    await state.setEnabled(ID, true);
    await until(() => expect(commands()).toHaveLength(4));
  });

  it("has stopped a plugin before the core is asked to remove it (#1948)", async () => {
    const { state } = start();
    await until(() => expect(commands()).toHaveLength(4));
    let left: string[] | null = null;
    const core = invoke.getMockImplementation()!;
    invoke.mockImplementation(async (command: string, args?: unknown) => {
      if (command === "plugin_remove") left = commands();
      return core(command, args);
    });
    await state.remove(ID);
    expect(left).toEqual([]);
  });

  it("unloads the plugin when the vault changes and when it closes", async () => {
    start();
    await until(() => expect(commands()).toHaveLength(4));
    open("/b");
    await until(() => expect(commands()).toEqual([]));
    open("/a");
    await until(() => expect(commands()).toHaveLength(4));
    open(null);
    await until(() => expect(commands()).toEqual([]));
  });

  it("starts a plugin anew for another vault that has it too", async () => {
    vaults["/b"] = [folder(ID)];
    start();
    await until(() => expect(commands()).toHaveLength(4));
    open("/b");
    await until(() => expect(pluginCodeStand().loaded).toEqual([ID, ID]));
    await until(() => expect(commands()).toHaveLength(4));
  });

  it("leaves a running plugin alone when the list is read again, until its files change", async () => {
    const { state } = start();
    await until(() => expect(commands()).toHaveLength(4));
    await state.refresh();
    await settle();
    expect(pluginCodeStand().loaded).toEqual([ID]);
    vaults["/a"] = [folder(ID, { sha256: "sha-2" })];
    await state.refresh();
    await until(() => expect(pluginCodeStand().loaded).toEqual([ID, ID]));
    await until(() => expect(commands()).toHaveLength(4));
  });

  it("marks a plugin that fails and tries it again only after it was switched off", async () => {
    pluginCodeStand().set(ID, plugin(`throw new Error("boom")`));
    const { state } = start();
    const failures = TestBed.inject(PluginFailures);
    await until(() => expect(failures.of(ID)).toBe("boom"));
    await state.refresh();
    await settle();
    expect(pluginCodeStand().loaded).toEqual([ID]);
    await state.setEnabled(ID, false);
    await until(() => expect(failures.of(ID)).toBeNull());
    pluginCodeStand().set(ID, mainJs);
    await state.setEnabled(ID, true);
    await until(() => expect(commands()).toHaveLength(4));
  });

  it("does not wait for a plugin that hangs in onload", async () => {
    vaults["/a"] = [folder("hangs"), folder(ID)];
    pluginCodeStand().set("hangs", plugin("await new Promise(() => {})"));
    const { state } = start();
    await until(() => expect(commands()).toHaveLength(4));
    await state.setEnabled(ID, false);
    await until(() => expect(commands()).toEqual([]));
  });

  it("writes no data of a plugin into the vault that opened after its own", async () => {
    vaults["/a"] = [folder("saver")];
    pluginCodeStand().set("saver", plugin("await this.saveData(1)", "await this.saveData(2)"));
    start();
    await until(() => expect(calls("plugin_data_save")).toHaveLength(1));
    await settle();
    open("/b");
    await settle();
    expect(calls("plugin_data_save")).toHaveLength(1);
    expect(TestBed.inject(PluginFailures).of("saver")).toBeNull();
  });

  it("lets the core refuse the data of a plugin while it already opens another vault", async () => {
    vaults["/a"] = [folder("saver")];
    pluginCodeStand().set(
      "saver",
      plugin(`await this.saveData(1);
        this.addCommand({ id: "save", name: "Save", callback: () => {
          this.saveData(2).catch((e) => console.warn(e.message));
          this.loadData().catch((e) => console.warn(e.message));
        } });`),
    );
    start();
    await until(() => expect(commands()).toEqual(["saver:save"]));
    expect(written).toEqual([["/a", "1"]]);
    // The core has `/b` open, the workspace still shows `/a`.
    coreAhead = "/b";
    TestBed.inject(CommandRegistry)
      .all()
      .find((c) => c.id === "saver:save")!
      .run();
    await settle();
    expect(written).toEqual([["/a", "1"]]);
    expect(calls("plugin_data_save").at(-1)![1]).toMatchObject({ vault: "key:/a" });
    expect(calls("plugin_data_load").at(-1)![1]).toMatchObject({ vault: "key:/a" });
    expect(vi.mocked(console.warn).mock.calls).toEqual([
      ["another vault is open"],
      ["another vault is open"],
    ]);
  });

  it("runs no plugin on a phone", async () => {
    document.documentElement.dataset["platform"] = "ios";
    const { state } = start();
    await until(() => expect(state.plugins()).toHaveLength(1));
    await settle();
    expect(pluginCodeStand().loaded).toEqual([]);
  });
});
