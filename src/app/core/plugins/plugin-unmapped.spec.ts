// @vitest-environment jsdom
import { computed, signal } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

import { LinkPasteService } from "../../features/links/link-paste.service";
import { CommandRegistry } from "../commands/command-registry";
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
import { enablePlugin, providePluginCodeStand, reloadPlugin } from "../../../testing/plugin-code";
import { PluginHost } from "./plugin-host";

const DEMO = { id: "demo", name: "Demo", version: "1.0.0" };
/** A `main.js` whose plugin runs `body` in `onload`. */
const plugin = (body: string) =>
  `const o = require("obsidian"); module.exports = class extends o.Plugin { async onload() { ${body} } };`;

const LATER = plugin(`
  this.app.early;
  this.addCommand({ id: "run", name: "Run", callback: () => this.app.later });
  this.addCommand({ id: "check", name: "Check", checkCallback: () => !!this.app.checked });
`);
/** The host tells its readers in a microtask. */
const told = () => Promise.resolve();

describe("PluginHost: the API a plugin uses that Nixe does not map (#1985)", () => {
  let host: PluginHost;
  let registry: CommandRegistry;

  beforeAll(() => {
    TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting());
  });

  beforeEach(() => {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        providePluginCodeStand(),
        { provide: DocumentService, useValue: { path: signal(null) } },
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
          TabsService,
          TemplateService,
          VaultOpsService,
        ].map((provide) => ({ provide, useValue: {} })),
        { provide: WorkspaceService, useValue: { vaultRoot: () => null } },
      ],
    });
    host = TestBed.inject(PluginHost);
    registry = TestBed.inject(CommandRegistry);
  });

  it("follows a name touched later, by a command", async () => {
    await enablePlugin(DEMO, LATER);
    const names = computed(() => host.unmapped("demo"));
    await told();
    expect(names()).toEqual(["app.early"]);
    registry.execute("demo:run");
    await told();
    expect(names()).toEqual(["app.early", "app.later"]);
  });

  it("records a name touched while a computed runs, as the palette asks a command", async () => {
    await enablePlugin(DEMO, LATER);
    const listed = computed(() => registry.all().filter((c) => c.when?.() ?? true).length);
    const names = computed(() => host.unmapped("demo"));
    await told();
    expect(names()).toEqual(["app.early"]);
    expect(listed()).toBeGreaterThan(0);
    await told();
    expect(names()).toEqual(["app.checked", "app.early"]);
  });

  it("starts over with a new run", async () => {
    await enablePlugin(DEMO, LATER);
    registry.execute("demo:run");
    await reloadPlugin(DEMO, plugin("this.app.other;"));
    expect(host.unmapped("demo")).toEqual(["app.other"]);
  });

  it("keeps the names of a plugin whose onload fails: it is still enabled", async () => {
    await expect(
      enablePlugin(DEMO, plugin(`this.app.missing; throw new Error("boom");`)),
    ).rejects.toThrow("boom");
    expect(host.unmapped("demo")).toEqual(["app.missing"]);
  });
});
