// @vitest-environment jsdom
import { TestBed } from "@angular/core/testing";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { HxSettingsRegistry } from "@gravionlabs/helix-app";
import { HxMessageService } from "@gravionlabs/helix-ui";
import { invoke } from "@tauri-apps/api/core";
import { beforeAll, beforeEach, afterEach, describe, expect, it, vi } from "vitest";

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
import { tooltipOf } from "./plugin-settings";
import { PluginTooltips } from "./plugin-tooltips";

const DEMO = { id: "highlightr", name: "Highlightr", version: "1.0.0" };

/** A plugin like Highlightr: loads its settings, saves them and has a settings tab. */
const HIGHLIGHTR = `
const { Plugin, PluginSettingTab, Setting, Notice } = require("obsidian");
class Tab extends PluginSettingTab {
  display() {
    const { containerEl } = this;
    containerEl.empty();
    new Setting(containerEl).setName("Color").setDesc("The default color").addText((t) =>
      t.setPlaceholder("yellow").setValue(this.plugin.settings.color).onChange(async (v) => {
        this.plugin.settings.color = v;
        await this.plugin.saveData(this.plugin.settings);
      }));
    new Setting(containerEl).setName("Bold").setTooltip("Bold text").addToggle((t) =>
      t.setValue(this.plugin.settings.bold).onChange(async (v) => {
        this.plugin.settings.bold = v;
        await this.plugin.saveData(this.plugin.settings);
      }));
    new Setting(containerEl).setName("Style").addDropdown((d) =>
      d.setTooltip("Pick one").addOption("a", "Alpha").addOptions({ b: "Beta" }).setValue("a").onChange((v) => { this.plugin.style = v; }));
    new Setting(containerEl).setName("Size").setHeading().addSlider((s) =>
      s.setLimits(1, 9, 2).setValue(3).setDynamicTooltip().onChange((v) => { this.plugin.size = v; }));
    new Setting(containerEl).setName("Reset").addButton((b) =>
      b.setButtonText("Reset now").setWarning().onClick(() => { this.plugin.reset = true; new Notice("reset"); }));
  }
}
module.exports = class extends Plugin {
  async onload() {
    this.settings = Object.assign({ color: "yellow", bold: false }, await this.loadData());
    this.addSettingTab(new Tab(this.app, this));
  }
};
`;

describe("plugin data, settings tab and notices", () => {
  const stored = new Map<string, string>();
  const calls: string[] = [];
  let host: PluginHost;
  let registry: HxSettingsRegistry;
  let messages: HxMessageService;

  beforeAll(() => {
    TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting());
  });

  beforeEach(() => {
    stored.clear();
    calls.length = 0;
    vi.spyOn(console, "info").mockImplementation(() => {});
    vi.mocked(invoke).mockImplementation((command: string, args?: unknown) => {
      const { id, text } = (args ?? {}) as { id: string; text: string };
      calls.push(command);
      if (command === "plugin_data_load") return Promise.resolve(stored.get(id) ?? null);
      if (command === "plugin_data_save") {
        stored.set(id, text);
        return Promise.resolve();
      }
      return Promise.reject(new Error(command));
    });
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        providePluginCodeStand(),
        {
          provide: DailyService,
          useValue: { config: () => Promise.resolve({ folder: "", format: "", template: "" }) },
        },
        { provide: EditorService, useValue: { handle: null } },
        { provide: DocumentService, useValue: { path: () => null } },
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
        { provide: WorkspaceService, useValue: { vaultRoot: () => null, vaultFiles: () => null } },
      ],
    });
    host = TestBed.inject(PluginHost);
    registry = TestBed.inject(HxSettingsRegistry);
    messages = TestBed.inject(HxMessageService);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  const page = () => registry.resolve("plugin-highlightr");
  const hasPage = () =>
    registry.groups().some((g) => g.pages.some((p) => p.id === "plugin-highlightr"));
  const items = () =>
    page()!
      .sections()
      .flatMap((s) => s.items);

  it("answers loadData with null when there is no data file", async () => {
    await enablePlugin(
      DEMO,
      `const o = require("obsidian"); module.exports = class extends o.Plugin {
        async onload() { this.first = await this.loadData(); } };`,
    );
    expect(calls).toEqual(["plugin_data_load"]);
    expect(stored.size).toBe(0);
  });

  it("saves and loads data as JSON", async () => {
    stored.set("highlightr", '{"color":"red"}');
    await enablePlugin(DEMO, HIGHLIGHTR);
    const color = items().find((i) => i.kind === "text")!;
    expect(color.kind === "text" && color.get()).toBe("red");
    if (color.kind === "text") await color.set("green");
    expect(JSON.parse(stored.get("highlightr")!)).toEqual({ color: "green", bold: false });
  });

  it("keeps saves of one plugin in order", async () => {
    await enablePlugin(
      DEMO,
      `const o = require("obsidian"); module.exports = class extends o.Plugin {
        async onload() { await Promise.all([this.saveData({ n: 1 }), this.saveData({ n: 2 }), this.saveData(undefined)]); } };`,
    );
    expect(stored.get("highlightr")).toBe("null");
    expect(calls).toEqual(["plugin_data_save", "plugin_data_save", "plugin_data_save"]);
  });

  it("shows the settings tab of an enabled plugin as a page with its controls", async () => {
    expect(hasPage()).toBe(false);
    await enablePlugin(DEMO, HIGHLIGHTR);
    expect(hasPage()).toBe(true);
    expect(registry.groups().find((g) => g.id === "plugins")?.pages[0]?.title).toBe("Highlightr");
    const list = items();
    expect(list.map((i) => [i.kind, i.label])).toEqual([
      ["text", "Color"],
      ["toggle", "Bold"],
      ["select", "Style"],
      ["number", "Size"],
      ["action", "Reset"],
    ]);
    expect(list[0]!.description).toBe("The default color");
    const select = list[2]!;
    expect(select.kind === "select" && select.options).toEqual([
      { value: "a", label: "Alpha" },
      { value: "b", label: "Beta" },
    ]);
    const slider = list[3]!;
    expect(slider.kind === "number" && [slider.min, slider.max, slider.step, slider.get()]).toEqual(
      [1, 9, 2, 3],
    );
    // Unmapped members are reported, not fatal.
    expect(host.unmapped("highlightr")).toContain("Setting.setHeading");
  });

  it("puts the tooltips of setTooltip on the names of the rows", async () => {
    await enablePlugin(DEMO, HIGHLIGHTR);
    expect(items().map(tooltipOf)).toEqual([
      undefined,
      "Bold text",
      "Pick one",
      undefined,
      undefined,
    ]);
    expect(host.unmapped("highlightr").filter((api) => api.includes("setTooltip"))).toEqual([]);
    const view = document.createElement("div");
    view.innerHTML = `<label class="hx-field-label"> Bold </label><label class="hx-field-label">Color</label>`;
    const titles = () => Array.from(view.children, (label) => (label as HTMLElement).title);
    const tooltips = TestBed.inject(PluginTooltips);
    tooltips.apply("appearance", view);
    expect(titles()).toEqual(["", ""]);
    tooltips.apply("plugin-highlightr", view);
    expect(titles()).toEqual(["Bold text", ""]);
  });

  it("persists a changed toggle and shows it again", async () => {
    await enablePlugin(DEMO, HIGHLIGHTR);
    const toggle = items().find((i) => i.kind === "toggle")!;
    if (toggle.kind !== "toggle") throw new Error("toggle");
    await toggle.set(true);
    expect(toggle.get()).toBe(true);
    expect(JSON.parse(stored.get("highlightr")!)).toMatchObject({ bold: true });
    // The same items stay: the page reads them again and gets the new value.
    const again = items().find((i) => i.kind === "toggle")!;
    expect(again.kind === "toggle" && again.get()).toBe(true);
  });

  it("runs the button and shows its notice", async () => {
    await enablePlugin(DEMO, HIGHLIGHTR);
    const button = items().find((i) => i.kind === "action")!;
    if (button.kind !== "action") throw new Error("action");
    expect(button.buttonLabel).toBe("Reset now");
    expect(button.severity).toBe("danger");
    await button.run();
    expect(messages.messages().map((m) => m.summary)).toEqual(["reset"]);
  });

  it("removes the settings tab when the plugin is disabled", async () => {
    await enablePlugin(DEMO, HIGHLIGHTR);
    expect(hasPage()).toBe(true);
    await host.disable("highlightr");
    expect(hasPage()).toBe(false);
  });

  it("removes the tab of a plugin whose onload fails afterwards", async () => {
    await expect(
      enablePlugin(
        DEMO,
        `const o = require("obsidian"); module.exports = class extends o.Plugin {
          onload() { this.addSettingTab(new o.PluginSettingTab(this.app, this)); throw new Error("no"); } };`,
      ),
    ).rejects.toThrow("no");
    expect(hasPage()).toBe(false);
  });

  it("shows several tabs of one plugin as sections of one page", async () => {
    await enablePlugin(
      DEMO,
      `const o = require("obsidian"); module.exports = class extends o.Plugin {
        onload() {
          for (const name of ["One", "Two"]) {
            const tab = new o.PluginSettingTab(this.app, this);
            tab.display = () => new o.Setting(tab.containerEl).setName(name).addToggle(() => {});
            this.addSettingTab(tab);
          }
        } };`,
    );
    expect(
      page()!
        .sections()
        .map((s) => s.items[0]!.label),
    ).toEqual(["One", "Two"]);
    await host.disable("highlightr");
    expect(hasPage()).toBe(false);
  });

  it("shows an error item for a tab whose display throws", async () => {
    await enablePlugin(
      DEMO,
      `const o = require("obsidian"); module.exports = class extends o.Plugin {
        onload() { const tab = new o.PluginSettingTab(this.app, this);
          tab.display = () => { throw new Error("broken tab"); }; this.addSettingTab(tab); } };`,
    );
    const [item] = items();
    expect(item?.kind).toBe("readonly");
    expect(item?.kind === "readonly" && item.value()).toContain("broken tab");
  });

  it("shows the controls of a tab that builds DOM like Highlightr does", async () => {
    await enablePlugin(
      DEMO,
      `const o = require("obsidian");
      class Tab extends o.PluginSettingTab {
        display() {
          const { containerEl } = this;
          containerEl.empty();
          containerEl.createEl("h1", { text: "Highlightr" });
          containerEl.createEl("p", { text: "Created by " }).createEl("a", { text: "x", href: "y" });
          new o.Setting(containerEl).setName("Method").addDropdown((d) =>
            d.addOptions({ a: "a", b: "b" }).setValue("a").onChange((v) => {
              this.plugin.saveData({ method: v }); try { this.display(); } catch {} }));
          const styles = new o.Setting(containerEl);
          styles.setName("Style").addDropdown((d) => d.addOption("c", "c"));
          const demo = createEl("p");
          demo.setAttribute("style", "x");
          demo.innerHTML = "<span></span>";
          styles.infoEl.appendChild(demo);
          const colors = new o.Setting(containerEl);
          const name = new o.TextComponent(colors.controlEl);
          name.setPlaceholder("Color name");
          name.inputEl.addClass("c");
          // Highlightr's save button reads the text and guards on it.
          globalThis.__text = [typeof name.inputEl.value, name.inputEl.value.replace(" ", "-")];
          colors.setName("Colors").setClass("k").addButton((b) => b.setClass("picker")).then(() => {
            document.querySelector(".picker").parentNode.removeChild(null);
          });
          throw new Error("Sortable: el must be an HTMLElement");
        }
      }
      module.exports = class extends o.Plugin {
        onload() { this.addSettingTab(new Tab(this.app, this)); } };`,
    );
    const list = items();
    expect(list.map((i) => [i.kind, i.label])).toEqual([
      ["select", "Method"],
      ["select", "Style"],
      ["action", "Colors"],
    ]);
    const method = list[0]!;
    if (method.kind !== "select") throw new Error("select expected");
    await method.set("b");
    await vi.waitFor(() => expect(stored.has("highlightr")).toBe(true));
    expect(JSON.parse(stored.get("highlightr")!)).toEqual({ method: "b" });
    expect(host.unmapped("highlightr").join()).toContain("PluginSettingTab.display");
    // An empty text input reads as the string "", so the plugin's `if (color && value)` fails.
    expect((globalThis as { __text?: unknown }).__text).toEqual(["string", ""]);
  });

  describe("Notice", () => {
    it("shows no Notice of onunload and none after the plugin is disabled", async () => {
      await enablePlugin(
        DEMO,
        `const o = require("obsidian"); module.exports = class extends o.Plugin {
          onload() { globalThis.__later = () => new o.Notice("late"); }
          onunload() { new o.Notice("bye"); } };`,
      );
      await host.disable("highlightr");
      expect(TestBed.inject(PluginFailures).of("highlightr")).toBeNull();
      expect(() => (globalThis as { __later?: () => void }).__later!()).not.toThrow();
      expect(messages.messages()).toEqual([]);
    });

    const notice = (args: string, body = "") =>
      enablePlugin(
        DEMO,
        `const o = require("obsidian"); module.exports = class extends o.Plugin {
          onload() { const n = new o.Notice(${args}); ${body} } };`,
      );

    it("shows a toast", async () => {
      await notice('"Saved"');
      expect(messages.messages()).toMatchObject([{ summary: "Saved", severity: "info" }]);
    });

    it("stays until closed with duration 0", async () => {
      await notice('"Sticky", 0');
      expect(messages.messages()[0]).toMatchObject({ summary: "Sticky", sticky: true });
    });

    it("changes the text with setMessage and closes with hide", async () => {
      await notice('"One"', 'n.setMessage("Two"); globalThis.__n = n;');
      expect(messages.messages().map((m) => m.summary)).toEqual(["Two"]);
      (globalThis as { __n?: { hide(): void } }).__n!.hide();
      expect(messages.messages()).toEqual([]);
    });

    it("is closed when the plugin is disabled", async () => {
      await notice('"Sticky", 0');
      await host.disable("highlightr");
      expect(messages.messages()).toEqual([]);
    });
  });
});
