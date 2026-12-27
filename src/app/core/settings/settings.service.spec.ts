// @vitest-environment jsdom
import "@angular/compiler";
import { ApplicationInitStatus } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

import { readFileSync } from "node:fs";
import { HxSettingsRegistry, provideHxSettings } from "@gravionlabs/helix-app";
import { HxTheme, provideHxTheme } from "@gravionlabs/helix-ui";

import { appConfig } from "../../app.config";
import { backend } from "../file/backend";
import { LEGACY_STORAGE_KEY, type StoredSettings } from "./settings-core";
import { SettingsService } from "./settings.service";
import { HX_SETTINGS_OPTIONS } from "./settings-options";

function stubMatchMedia(): void {
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: () => undefined }));
  window.matchMedia = (() => ({
    matches: false,
    addEventListener: () => undefined,
  })) as unknown as typeof window.matchMedia;
}

describe("SettingsService storage", () => {
  const read = vi.spyOn(backend, "readAppSettings");
  const write = vi.spyOn(backend, "writeAppSettings");

  beforeAll(() => TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting()));

  beforeEach(() => {
    read.mockReset();
    write.mockReset().mockResolvedValue(undefined);
    localStorage.clear();
    stubMatchMedia();
    TestBed.resetTestingModule();
  });

  it("applies the settings file at load, without a restart", async () => {
    read.mockResolvedValue(JSON.stringify({ theme: "dark", zoom: 130 }));
    const settings = TestBed.inject(SettingsService);
    await settings.load();
    expect(settings.themeMode()).toBe("dark");
    expect(settings.zoom()).toBe(130);
  });

  it("keeps the agent for skills across a restart and defaults to claude (#1122)", async () => {
    read.mockResolvedValue(JSON.stringify({}));
    const first = TestBed.inject(SettingsService);
    await first.load();
    expect(first.skillAgent()).toBe("claude");
    read.mockResolvedValue(JSON.stringify({ skillAgent: "opencode" }));
    TestBed.resetTestingModule();
    const second = TestBed.inject(SettingsService);
    await second.load();
    expect(second.skillAgent()).toBe("opencode");
  });

  it("shows the formatting toolbox by default and keeps it hidden across a restart (#1211)", async () => {
    read.mockResolvedValue(JSON.stringify({}));
    const first = TestBed.inject(SettingsService);
    await first.load();
    expect(first.formattingToolbox()).toBe(true);
    first.formattingToolbox.set(false);
    TestBed.tick();
    await vi.waitFor(() =>
      expect(write.mock.calls.at(-1)?.[0]).toMatch(/"formattingToolbox":\s*false/),
    );
    read.mockResolvedValue(write.mock.calls.at(-1)![0]);
    TestBed.resetTestingModule();
    localStorage.clear();
    const second = TestBed.inject(SettingsService);
    await second.load();
    expect(second.formattingToolbox()).toBe(false);
  });

  it("pairs brackets by default and keeps it off across a restart (#1986)", async () => {
    read.mockResolvedValue(JSON.stringify({}));
    const first = TestBed.inject(SettingsService);
    await first.load();
    expect(first.autoPair()).toBe(true);
    first.autoPair.set(false);
    TestBed.tick();
    await vi.waitFor(() => expect(write.mock.calls.at(-1)?.[0]).toMatch(/"autoPair":\s*false/));
    read.mockResolvedValue(write.mock.calls.at(-1)![0]);
    TestBed.resetTestingModule();
    localStorage.clear();
    const second = TestBed.inject(SettingsService);
    await second.load();
    expect(second.autoPair()).toBe(false);
  });

  it("keeps the dimension of the graph across a restart (#1228)", async () => {
    read.mockResolvedValue(JSON.stringify({}));
    const first = TestBed.inject(SettingsService);
    await first.load();
    expect(first.graphDimensions()).toBe(2);
    first.graphDimensions.set(3);
    TestBed.tick();
    await vi.waitFor(() => expect(write.mock.calls.at(-1)?.[0]).toMatch(/"graphDimensions":\s*3/));
    read.mockResolvedValue(write.mock.calls.at(-1)![0]);
    TestBed.resetTestingModule();
    localStorage.clear();
    const second = TestBed.inject(SettingsService);
    await second.load();
    expect(second.graphDimensions()).toBe(3);
  });

  it.each([4, "3", null])("reads a graph dimension of %j as 2D (#1228)", async (stored) => {
    read.mockResolvedValue(JSON.stringify({ graphDimensions: stored }));
    const settings = TestBed.inject(SettingsService);
    await settings.load();
    expect(settings.graphDimensions()).toBe(2);
  });

  it("keeps the toolbar buttons across a restart, also an empty list (#1213)", async () => {
    read.mockResolvedValue(JSON.stringify({}));
    const first = TestBed.inject(SettingsService);
    await first.load();
    first.toolbarCommands.set([]);
    TestBed.tick();
    await vi.waitFor(() =>
      expect(write.mock.calls.at(-1)?.[0]).toMatch(/"toolbarCommands":\s*\[\]/),
    );
    read.mockResolvedValue(write.mock.calls.at(-1)![0]);
    TestBed.resetTestingModule();
    localStorage.clear();
    const second = TestBed.inject(SettingsService);
    await second.load();
    expect(second.toolbarCommands()).toEqual([]);
  });

  it("keeps the zoom of this device and starts at 100 % on a device without one", async () => {
    read.mockResolvedValue(JSON.stringify({ zoom: 130 }));
    const settings = TestBed.inject(SettingsService);
    await settings.load();
    expect(settings.zoom()).toBe(130);
    TestBed.resetTestingModule();
    read.mockResolvedValue(JSON.stringify({}));
    const other = TestBed.inject(SettingsService);
    await other.load();
    expect(other.zoom()).toBe(100);
  });

  it("restores the active view, the collapsed sidebar and its width", async () => {
    read.mockResolvedValue(
      JSON.stringify({ activeView: "git", sidebar: false, sidebarWidth: 333 }),
    );
    const settings = TestBed.inject(SettingsService);
    await settings.load();
    expect(settings.activeView()).toBe("git");
    expect(settings.sidebarVisible()).toBe(false);
    expect(settings.sidebarWidth()).toBe(333);
  });

  it("writes the active view to the file", async () => {
    read.mockResolvedValue(JSON.stringify({}));
    const settings = TestBed.inject(SettingsService);
    await settings.load();
    settings.activeView.set("search");
    TestBed.tick();
    await settings.flush();
    expect(JSON.parse(write.mock.calls.at(-1)![0]).activeView).toBe("search");
  });

  it("save() writes a change at once, before the effect runs", async () => {
    read.mockResolvedValue(JSON.stringify({}));
    const settings = TestBed.inject(SettingsService);
    await settings.load();
    settings.terminalEnabled.set(true);
    await settings.save();
    expect(JSON.parse(write.mock.calls.at(-1)![0]).terminalEnabled).toBe(true);
  });

  it("migrates the localStorage entry into the file on the first start", async () => {
    localStorage.setItem(
      LEGACY_STORAGE_KEY,
      JSON.stringify({ theme: "light", lastFolder: "/v", recentVaults: ["/v"] }),
    );
    read.mockResolvedValue(null);
    const settings = TestBed.inject(SettingsService);
    await settings.load();
    await settings.flush();
    expect(settings.lastFolder()).toBe("/v");
    expect(write).toHaveBeenCalledTimes(1);
    expect(JSON.parse(write.mock.calls[0][0])).toMatchObject({
      theme: "light",
      lastFolder: "/v",
      recentVaults: ["/v"],
    });
    expect(localStorage.getItem(LEGACY_STORAGE_KEY)).toBeNull();
  });

  it("writes a change to the file", async () => {
    read.mockResolvedValue(JSON.stringify({}));
    const settings = TestBed.inject(SettingsService);
    await settings.load();
    write.mockClear();
    settings.math.set(false);
    TestBed.tick();
    await settings.flush();
    expect(JSON.parse(write.mock.calls.at(-1)![0]).math).toBe(false);
  });

  it("keeps using localStorage and never writes the file when it cannot be read", async () => {
    read.mockRejectedValue(new Error("denied"));
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const settings = TestBed.inject(SettingsService);
    await settings.load();
    settings.zoom.set(150);
    TestBed.tick();
    await settings.flush();
    expect(write).not.toHaveBeenCalled();
    expect(JSON.parse(localStorage.getItem(LEGACY_STORAGE_KEY)!).zoom).toBe(150);
  });

  it("leaves a damaged settings file untouched", async () => {
    read.mockResolvedValue("{broken");
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const settings = TestBed.inject(SettingsService);
    await settings.load();
    settings.zoom.set(140);
    TestBed.tick();
    await settings.flush();
    expect(write).not.toHaveBeenCalled();
  });

  it("toggles the properties between hidden and the last shown state (#406)", async () => {
    read.mockResolvedValue(JSON.stringify({ propertiesDisplay: "visible" }));
    const settings = TestBed.inject(SettingsService);
    await settings.load();
    settings.toggleProperties();
    expect(settings.propertiesDisplay()).toBe("hidden");
    settings.toggleProperties();
    expect(settings.propertiesDisplay()).toBe("visible");
  });

  it("starts hidden on a new install and shows the folded line when toggled on", async () => {
    read.mockResolvedValue(JSON.stringify({}));
    const settings = TestBed.inject(SettingsService);
    await settings.load();
    expect(settings.propertiesDisplay()).toBe("hidden");
    settings.toggleProperties();
    expect(settings.propertiesDisplay()).toBe("folded");
  });
});

describe("SettingsService theme", () => {
  /** `prefers-color-scheme: dark` as the system reports it; `change` fires the listeners of HxTheme. */
  let systemDark = false;
  let listeners: ((e: { matches: boolean }) => void)[] = [];
  const media = () => ({
    get matches() {
      return systemDark;
    },
    addEventListener: (_: string, fn: (e: { matches: boolean }) => void) => listeners.push(fn),
    removeEventListener: () => undefined,
  });
  const changeSystem = (dark: boolean) => {
    systemDark = dark;
    for (const fn of listeners) fn({ matches: dark });
  };

  beforeAll(() => {
    try {
      TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting());
    } catch {
      // already initialised by an earlier suite in this file
    }
  });

  beforeEach(() => {
    localStorage.clear();
    systemDark = false;
    listeners = [];
    vi.stubGlobal("matchMedia", media);
    window.matchMedia = media as unknown as typeof window.matchMedia;
    vi.spyOn(backend, "readAppSettings").mockResolvedValue(JSON.stringify({}));
    vi.spyOn(backend, "writeAppSettings").mockReset().mockResolvedValue(undefined);
    document.documentElement.className = "";
    document.documentElement.removeAttribute("style");
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [provideHxTheme({ storageKey: null }), provideHxSettings(HX_SETTINGS_OPTIONS)],
    });
  });

  /** The service and HxTheme with the settings view set up, as in the app. */
  function setUp() {
    const settings = TestBed.inject(SettingsService);
    const theme = TestBed.inject(HxTheme);
    TestBed.inject(HxSettingsRegistry);
    TestBed.tick();
    return { settings, theme, store: settings.appearanceStore };
  }

  const written = () =>
    JSON.parse(vi.mocked(backend.writeAppSettings).mock.calls.at(-1)![0]) as StoredSettings;

  it("switches the class .app-dark of HxTheme with the stored setting and sets no data-theme", () => {
    const { settings } = setUp();
    settings.themeMode.set("dark");
    TestBed.tick();
    expect(document.documentElement.classList.contains("app-dark")).toBe(true);
    expect(document.documentElement.dataset["theme"]).toBeUndefined();

    settings.themeMode.set("light");
    TestBed.tick();
    expect(document.documentElement.classList.contains("app-dark")).toBe(false);
  });

  it("follows the system in the mode system through HxTheme", () => {
    systemDark = true;
    const { settings, theme } = setUp();
    expect(settings.themeMode()).toBe("system");
    expect(theme.mode()).toBe("system");
    expect(settings.dark()).toBe(true);
    expect(document.documentElement.classList.contains("app-dark")).toBe(true);

    changeSystem(false);
    TestBed.tick();
    expect(theme.dark()).toBe(false);
    expect(settings.dark()).toBe(false);
  });

  it("sets the mode through the store: the signal, the settings file and HxTheme follow", async () => {
    const { settings, theme, store } = setUp();
    await settings.load();
    await store.setMode("dark");
    TestBed.tick();
    await settings.flush();
    expect(settings.themeMode()).toBe("dark");
    expect(store.mode()).toBe("dark");
    expect(theme.mode()).toBe("dark");
    expect(theme.dark()).toBe(true);
    expect(written().theme).toBe("dark");

    changeSystem(true);
    await store.setMode("system");
    TestBed.tick();
    expect(theme.mode()).toBe("system");
    expect(settings.dark()).toBe(true);

    await store.setMode("sepia" as "dark");
    TestBed.tick();
    expect(settings.themeMode()).toBe("system");
  });

  it("sets the density through the store: the signal, the settings file and HxTheme follow", async () => {
    const { settings, theme, store } = setUp();
    await settings.load();
    expect(store.density!()).toBeNull();
    await store.setDensity!("compact");
    TestBed.tick();
    await settings.flush();
    expect(settings.density()).toBe("compact");
    expect(theme.density()).toBe("compact");
    expect(written().density).toBe("compact");

    await store.setDensity!("roomy" as "compact");
    TestBed.tick();
    expect(settings.density()).toBeNull();
    expect(theme.density()).toBe("comfortable");
  });

  it("sets the UI font through the store, sanitized, and helix applies it to the root", async () => {
    const { settings, store } = setUp();
    await settings.load();
    const root = document.documentElement.style;
    expect(root.fontSize).toBe("14px");

    await store.setUiFontFamily("  Inter, sans-serif ");
    await store.setUiFontSize(18);
    TestBed.tick();
    await settings.flush();
    expect(settings.uiFontFamily()).toBe("Inter, sans-serif");
    expect(settings.uiFontSize()).toBe(18);
    expect(written().uiFontFamily).toBe("Inter, sans-serif");
    expect(written().uiFontSize).toBe(18);
    expect(root.getPropertyValue("--hx-font-family")).toBe("Inter, sans-serif");
    expect(root.fontSize).toBe("18px");

    await store.setUiFontSize(99);
    await store.setUiFontFamily("x; color: red");
    TestBed.tick();
    expect(settings.uiFontSize()).toBe(24);
    expect(settings.uiFontFamily()).toBe("");
    expect(root.getPropertyValue("--hx-font-family")).toBe("");

    await store.setUiFontSize(Number.NaN);
    expect(settings.uiFontSize()).toBe(24);
  });

  it("gives HxTheme the mode of a stored theme after load()", async () => {
    vi.mocked(backend.readAppSettings).mockResolvedValue(
      JSON.stringify({ theme: "light", density: "compact", uiFontSize: 16 }),
    );
    systemDark = true;
    const { settings, theme } = setUp();
    await settings.load();
    TestBed.tick();
    expect(theme.mode()).toBe("light");
    expect(theme.dark()).toBe(false);
    expect(settings.dark()).toBe(false);
    expect(theme.density()).toBe("compact");
    expect(document.documentElement.style.fontSize).toBe("16px");
  });

  it("cycles the theme system → light → dark and HxTheme follows", () => {
    const { settings, theme } = setUp();
    const seen: string[] = [];
    for (let i = 0; i < 3; i++) {
      settings.cycleTheme();
      TestBed.tick();
      seen.push(`${settings.themeMode()}/${theme.mode()}`);
    }
    expect(seen).toEqual(["light/light", "dark/dark", "system/system"]);
  });

  it("writes nothing to localStorage once the settings file is read", async () => {
    const { settings, store } = setUp();
    await settings.load();
    localStorage.clear();
    const setItem = vi.spyOn(Storage.prototype, "setItem");
    await store.setMode("dark");
    await store.setDensity!("compact");
    await store.setUiFontFamily("Inter");
    await store.setUiFontSize(16);
    settings.cycleTheme();
    TestBed.tick();
    await settings.flush();
    expect(setItem).not.toHaveBeenCalled();
    expect(localStorage.length).toBe(0);
    setItem.mockRestore();
  });

  it("has no prefers-color-scheme watcher of its own", () => {
    const source = readFileSync("src/app/core/settings/settings.service.ts", "utf8");
    expect(source).not.toContain("matchMedia");
    expect(source).not.toContain("prefers-color-scheme");
    expect(source).not.toContain("setDark");
  });
});

describe("app providers (#728)", () => {
  beforeAll(() => {
    try {
      TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting());
    } catch {
      // already initialised by an earlier suite in this file
    }
  });

  beforeEach(() => {
    localStorage.clear();
    stubMatchMedia();
    TestBed.resetTestingModule();
  });

  it("register the helix settings groups with nixe's store", async () => {
    vi.spyOn(backend, "readAppSettings").mockResolvedValue(JSON.stringify({ theme: "light" }));
    vi.spyOn(backend, "writeAppSettings").mockResolvedValue(undefined);
    TestBed.configureTestingModule({ providers: appConfig.providers });
    const registry = TestBed.inject(HxSettingsRegistry);
    const settings = TestBed.inject(SettingsService);
    const theme = TestBed.inject(HxTheme);
    // The settings file is read by an app initializer.
    await TestBed.inject(ApplicationInitStatus).donePromise;
    TestBed.tick();
    expect(registry.groups().map((g) => g.title)).toEqual(["Appearance & Behavior", "General"]);
    expect(theme.mode()).toBe("light");

    localStorage.clear();
    await settings.appearanceStore.setMode("dark");
    TestBed.tick();
    await settings.flush();
    expect(theme.mode()).toBe("dark");
    expect(Object.keys(localStorage)).toEqual([]);
  });
});

describe("SettingsService right panel tabs", () => {
  beforeEach(() => {
    vi.spyOn(backend, "readAppSettings").mockResolvedValue(null);
    vi.spyOn(backend, "writeAppSettings").mockResolvedValue(undefined);
    localStorage.clear();
    stubMatchMedia();
    TestBed.resetTestingModule();
  });

  it("is closed by default and shows one tab at a time", () => {
    const settings = TestBed.inject(SettingsService);
    expect(settings.panelOpen()).toBe(false);
    settings.showPanelTab("links");
    expect(settings.panelOpen()).toBe(true);
    expect(settings.panelTab()).toBe("links");
    settings.showPanelTab("outline");
    expect(settings.panelTab()).toBe("outline");
    expect(settings.backlinksVisible()).toBe(false);
  });

  it("closes the panel and keeps nothing open for the vault", () => {
    const settings = TestBed.inject(SettingsService);
    settings.showPanelTab("links");
    settings.closePanel();
    expect([settings.panelOpen(), settings.outlineVisible(), settings.backlinksVisible()]).toEqual([
      false,
      false,
      false,
    ]);
  });

  it("toggles a tab: opens it, switches to it, closes it when it is the open one", () => {
    const settings = TestBed.inject(SettingsService);
    settings.togglePanelTab("outline");
    expect([settings.panelOpen(), settings.panelTab()]).toEqual([true, "outline"]);
    settings.togglePanelTab("links");
    expect([settings.panelOpen(), settings.panelTab()]).toEqual([true, "links"]);
    settings.togglePanelTab("links");
    expect(settings.panelOpen()).toBe(false);
  });

  it("has a Related tab that is open next to Links and toggles like the others", () => {
    const settings = TestBed.inject(SettingsService);
    settings.togglePanelTab("related");
    expect([settings.panelOpen(), settings.panelTab()]).toEqual([true, "related"]);
    settings.showPanelTab("links");
    expect(settings.panelTab()).toBe("links");
    settings.showPanelTab("related");
    settings.togglePanelTab("related");
    expect(settings.panelOpen()).toBe(false);
    settings.showPanelTab("related");
    settings.showPanelTab("outline");
    expect(settings.panelTab()).toBe("outline");
  });

  it("has a Properties tab that shares the stored flag with Links and toggles like the others", () => {
    const settings = TestBed.inject(SettingsService);
    settings.togglePanelTab("properties");
    expect([settings.panelOpen(), settings.panelTab()]).toEqual([true, "properties"]);
    settings.showPanelTab("links");
    expect(settings.panelTab()).toBe("links");
    settings.showPanelTab("properties");
    settings.showPanelTab("related");
    expect(settings.panelTab()).toBe("related");
    settings.showPanelTab("properties");
    settings.togglePanelTab("properties");
    expect(settings.panelOpen()).toBe(false);
  });

  it("shows the outline when an old setting has both panels on", () => {
    const settings = TestBed.inject(SettingsService);
    settings.outlineVisible.set(true);
    settings.backlinksVisible.set(true);
    expect(settings.panelTab()).toBe("outline");
  });
});
