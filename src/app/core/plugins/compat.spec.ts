// @vitest-environment jsdom
import { readFileSync } from "node:fs";

import { signal } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { history } from "@codemirror/commands";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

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
import { PluginFailures } from "./plugin-failures";
import { enablePlugin, providePluginCodeStand } from "../../../testing/plugin-code";
import { PluginHost } from "./plugin-host";
import { PluginMarkdown } from "./plugin-markdown";

/**
 * The compatibility matrix of `docs/plugins.md`: each target plugin loads from its folder and its
 * main function does what the matrix says. Number Headings and Calendar are the released builds;
 * Obsidian Charts and Highlightr are hand-written stand-ins (their licenses rule out vendoring).
 */
const load = (folder: string) => {
  const dir = `fixtures/plugins/${folder}`;
  return {
    manifest: JSON.parse(readFileSync(`${dir}/manifest.json`, "utf8")) as unknown,
    mainJs: readFileSync(`${dir}/main.js`, "utf8"),
  };
};

describe("Plugin compatibility", () => {
  const path = signal<string | null>(null);
  let view: EditorView | null = null;
  let host: PluginHost;
  let registry: CommandRegistry;
  let failures: PluginFailures;

  beforeAll(() => {
    TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting());
  });

  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(console, "info").mockImplementation(() => {});
    vi.spyOn(console, "debug").mockImplementation(() => {});
    path.set(null);
    view = null;
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        providePluginCodeStand(),
        { provide: DocumentService, useValue: { path } },
        {
          provide: DailyService,
          useValue: { config: () => Promise.resolve({ folder: "", format: "", template: "" }) },
        },
        { provide: EditorService, useValue: { handle: { view: () => view } } },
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
          useValue: { activeTab: () => ({ doc: { path }, view: () => null }) },
        },
        { provide: WorkspaceService, useValue: { vaultRoot: () => null, vaultFiles: () => null } },
      ],
    });
    host = TestBed.inject(PluginHost);
    registry = TestBed.inject(CommandRegistry);
    failures = TestBed.inject(PluginFailures);
  });

  afterEach(async () => {
    view?.destroy();
    for (const id of ["number-headings-obsidian", "calendar", "obsidian-charts", "highlightr"]) {
      await host.disable(id);
    }
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("Number Headings loads and registers its four commands", async () => {
    const { manifest, mainJs } = load("number-headings-obsidian");
    await enablePlugin(manifest, mainJs);
    expect(failures.of("number-headings-obsidian")).toBeNull();
    expect(registry.all().map((c) => c.id)).toEqual([
      "number-headings-obsidian:number-headings-with-options",
      "number-headings-obsidian:number-headings",
      "number-headings-obsidian:remove-number-headings",
      "number-headings-obsidian:save-settings-to-front-matter",
    ]);
  });

  it("Calendar loads and registers its commands", async () => {
    const { manifest, mainJs } = load("calendar");
    await enablePlugin(manifest, mainJs);
    expect(failures.of("calendar")).toBeNull();
    expect(registry.all().map((c) => c.id).length).toBeGreaterThan(0);
    expect(registry.all().every((c) => c.id.startsWith("calendar:"))).toBe(true);
  });

  it.each(["number-headings-obsidian", "highlightr", "obsidian-charts"])(
    "%s touches no API that is not mapped when it loads (#1985)",
    async (folder) => {
      const { manifest, mainJs } = load(folder);
      await enablePlugin(manifest, mainJs);
      expect(host.unmapped(folder)).toEqual([]);
    },
  );

  it("names the API Calendar touches that Nixe lacks, until it is disabled (#1985)", async () => {
    const { manifest, mainJs } = load("calendar");
    await enablePlugin(manifest, mainJs);
    expect(host.unmapped("calendar")).toEqual([
      "app.plugins",
      "app.plugins.getPlugin",
      "app.workspace.layoutReady",
      "app.workspace.trigger",
    ]);
    await host.disable("calendar");
    expect(host.unmapped("calendar")).toEqual([]);
  });

  it("reads the small API that the matrix maps: daily notes, isMobile, normalizePath, recurseChildren, toggleClass", async () => {
    const seen: Record<string, unknown> = {};
    (globalThis as { compatSeen?: object }).compatSeen = seen;
    await enablePlugin(
      { id: "small", name: "Small", version: "1.0.0" },
      `const o = require("obsidian"); module.exports = class extends o.Plugin {
        onload() {
          const seen = globalThis.compatSeen;
          seen.daily = this.app.internalPlugins.getPluginById("daily-notes").instance.options;
          seen.mobile = this.app.isMobile;
          seen.path = o.normalizePath("/a//b/c/");
          const folder = Object.assign(Object.create(o.TFolder.prototype), { children: [] });
          o.Vault.recurseChildren(folder, (f) => seen.visited = (seen.visited ?? 0) + 1);
          const el = document.createElement("div");
          el.toggleClass("on", true);
          seen.toggled = el.hasClass("on");
          el.toggleClass("on", false);
          seen.untoggled = el.hasClass("on");
        } };`,
    );
    expect(seen).toEqual({
      daily: { folder: "", format: "", template: "" },
      mobile: false,
      path: "a/b/c",
      toggled: true,
      untoggled: false,
      visited: 1, // the folder itself, with no children
    });
    expect(host.unmapped("small")).toEqual([]);
    delete (globalThis as { compatSeen?: object }).compatSeen;
  });

  describe("Obsidian Charts (stand-in)", () => {
    it("draws a chart block in the preview", async () => {
      const { manifest, mainJs } = load("obsidian-charts");
      await enablePlugin(manifest, mainJs);
      const markdown = TestBed.inject(PluginMarkdown);
      const root = document.createElement("div");
      root.innerHTML = '<pre><code class="language-chart">type: bar\n</code></pre>';
      await markdown.process(root, { path: "N.md", vaultRoot: null, text: "" });
      expect(root.textContent).toBe("chart:bar");
    });

    it("inserts a chart block with its editor command", async () => {
      const { manifest, mainJs } = load("obsidian-charts");
      await enablePlugin(manifest, mainJs);
      path.set("/v/Note.md");
      view = new EditorView({ state: EditorState.create({ doc: "", extensions: [history()] }) });
      expect(registry.execute("obsidian-charts:insert-chart")).toBe(true);
      expect(view.state.doc.toString()).toBe("```chart\ntype: line\n```");
    });
  });

  describe("Highlightr (stand-in)", () => {
    it("marks the code blocks of the preview", async () => {
      const { manifest, mainJs } = load("highlightr");
      await enablePlugin(manifest, mainJs);
      const markdown = TestBed.inject(PluginMarkdown);
      const root = document.createElement("div");
      root.innerHTML = "<pre><code>let a = 1;</code></pre>";
      await markdown.process(root, { path: "N.md", vaultRoot: null, text: "" });
      expect(root.querySelector("code")?.classList.contains("highlightr")).toBe(true);
    });

    it("wraps the selection in highlight marks with its editor command", async () => {
      const { manifest, mainJs } = load("highlightr");
      await enablePlugin(manifest, mainJs);
      path.set("/v/Note.md");
      view = new EditorView({
        state: EditorState.create({ doc: "a word b", selection: { anchor: 2, head: 6 } }),
      });
      expect(registry.execute("highlightr:highlight-selection")).toBe(true);
      expect(view.state.doc.toString()).toBe("a ==word== b");
    });
  });
});
