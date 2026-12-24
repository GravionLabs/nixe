// @vitest-environment jsdom
import { readFileSync } from "node:fs";

import { signal } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

import { LinkPasteService } from "../../features/links/link-paste.service";
import { CommandRegistry } from "../commands/command-registry";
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
import {
  enablePlugin,
  pluginCodeStand,
  providePluginCodeStand,
  reloadPlugin,
} from "../../../testing/plugin-code";
import { PluginFailures } from "./plugin-failures";
import { PluginHost } from "./plugin-host";

const FIXTURE = "fixtures/plugins/number-headings-obsidian";
const manifest: unknown = JSON.parse(readFileSync(`${FIXTURE}/manifest.json`, "utf8"));
const mainJs = readFileSync(`${FIXTURE}/main.js`, "utf8");

const DEMO = { id: "demo", name: "Demo", version: "1.0.0" };
/** A `main.js` whose plugin adds the command `id` in `onload`. */
const withCommand = (id: string) =>
  `const o = require("obsidian"); module.exports = class extends o.Plugin {
    onload() { this.addCommand({ id: "${id}", name: "${id}", callback() {} }); } };`;

/** Loading (docs/plugins.md): the code comes from the loader of `PLUGIN_CODE_LOADER` (ADR 0023). */
describe("PluginHost loading", () => {
  let host: PluginHost;
  let registry: CommandRegistry;
  let failures: PluginFailures;

  beforeAll(() => {
    TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting());
  });

  beforeEach(() => {
    // Number Headings starts an interval in onload.
    vi.useFakeTimers();
    vi.spyOn(console, "info").mockImplementation(() => {});
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        providePluginCodeStand(),
        { provide: DocumentService, useValue: { path: signal(null) } },
        { provide: EditorService, useValue: { handle: null } },
        ...[
          LinkPasteService,
          NewLinkService,
          OutlineService,
          RecentPickerService,
          SearchService,
          ShellService,
          SwitcherService,
          TabsService,
          TemplateService,
          VaultOpsService,
        ].map((provide) => ({ provide, useValue: {} })),
        { provide: WorkspaceService, useValue: { vaultRoot: () => null } },
      ],
    });
    host = TestBed.inject(PluginHost);
    registry = TestBed.inject(CommandRegistry);
    failures = TestBed.inject(PluginFailures);
  });

  afterEach(async () => {
    await host.disable("number-headings-obsidian");
    await host.disable("demo");
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("loads the fixture plugin through the replaceable loader and registers its commands", async () => {
    const stand = pluginCodeStand();
    stand.set("number-headings-obsidian", mainJs);
    await host.enable(manifest, "/vault");
    expect(stand.loaded).toEqual(["number-headings-obsidian"]);
    expect(registry.all().map((c) => c.id)).toEqual([
      "number-headings-obsidian:number-headings-with-options",
      "number-headings-obsidian:number-headings",
      "number-headings-obsidian:remove-number-headings",
      "number-headings-obsidian:save-settings-to-front-matter",
    ]);
  });

  it("reports a main.js with a syntax error as a failed plugin that registered nothing", async () => {
    const broken = `${withCommand("a")}\nmodule.exports = class {`;
    await expect(enablePlugin(DEMO, broken)).rejects.toThrow(SyntaxError);
    expect(failures.of("demo")).not.toBeNull();
    expect(registry.all()).toEqual([]);
    expect(host.registrationCount("demo")).toBe(0);
    // Fixed, it loads.
    await enablePlugin(DEMO, withCommand("a"));
    expect(failures.of("demo")).toBeNull();
    expect(registry.all().map((c) => c.id)).toEqual(["demo:a"]);
  });

  it("reports a plugin whose code the loader refuses as failed", async () => {
    // The stand has no code for it, as the core has none for a plugin that is not confirmed.
    await expect(host.enable(DEMO, "/vault")).rejects.toThrow('No main.js for "demo"');
    expect(failures.of("demo")).toBe('No main.js for "demo"');
    expect(host.registrationCount("demo")).toBe(0);
  });

  it("loads the current code on a reload", async () => {
    await enablePlugin(DEMO, withCommand("old"));
    await reloadPlugin(DEMO, withCommand("new"));
    expect(pluginCodeStand().loaded).toEqual(["demo", "demo"]);
    expect(registry.all().map((c) => c.id)).toEqual(["demo:new"]);
  });

  it.each([{}, { ...DEMO, id: "a:b" }, { ...DEMO, name: "" }])(
    "refuses the manifest %j before it loads any code",
    async (bad) => {
      await expect(enablePlugin(bad, withCommand("a"))).rejects.toThrow('"path"');
      expect(pluginCodeStand().loaded).toEqual([]);
    },
  );

  it("refuses other modules than obsidian", async () => {
    await expect(enablePlugin(DEMO, `require("fs");`)).rejects.toThrow('"fs" is not available');
  });

  it("refuses a main.js without a Plugin class", async () => {
    await expect(enablePlugin(DEMO, `module.exports = {};`)).rejects.toThrow("exports no Plugin");
  });
});
