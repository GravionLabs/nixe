// @vitest-environment jsdom
// The Plugins page as `SettingsPageService` registers it (#910).
import "@angular/compiler";
import { signal } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { provideHxAppInfo, HxSettingsRegistry, provideHxSettings } from "@gravionlabs/helix-app";
import type { HxSettingItem } from "@gravionlabs/helix-app";
import { provideHxTheme } from "@gravionlabs/helix-ui";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { backend } from "../file/backend";
import { PluginFailures } from "../plugins/plugin-failures";
import { PluginState } from "../plugins/plugin-state";
import { WorkspaceService } from "../workspace/workspace.service";
import { SettingsPageService } from "./settings-page.service";
import { HX_SETTINGS_OPTIONS } from "./settings.service";

describe("settings page: plugins", () => {
  const vaultRoot = signal<string | null>(null);

  beforeAll(() => TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting()));

  beforeEach(() => {
    vaultRoot.set(null);
    window.matchMedia = (() => ({
      matches: false,
      addEventListener: () => undefined,
    })) as unknown as typeof window.matchMedia;
    localStorage.clear();
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        { provide: WorkspaceService, useValue: { vaultRoot, inboxRole: signal(null) } },
        provideHxAppInfo({ version: "1.4.0" }),
        provideHxTheme({ storageKey: null }),
        provideHxSettings(HX_SETTINGS_OPTIONS),
      ],
    });
    TestBed.inject(SettingsPageService);
  });

  const items = () =>
    TestBed.inject(HxSettingsRegistry)
      .groups()
      .flatMap((group) => group.pages)
      .find((page) => page.id === "plugins")!
      .sections()
      .flatMap((section) => section.items);
  const item = (id: string): HxSettingItem | undefined => items().find((i) => i.id === id);

  it("shows the error of a plugin that failed and lets it be switched (#911)", async () => {
    vi.spyOn(backend, "pluginsList").mockResolvedValue({
      vault: "/v",
      plugins: [
        {
          id: "demo",
          manifest: JSON.stringify({ id: "demo", name: "Demo", version: "1.0.0" }),
          fault: null,
          sha256: "ab",
          enabled: true,
          changed: false,
        },
      ],
    });
    vaultRoot.set("/v");
    await TestBed.inject(PluginState).refresh();
    const toggle = () => {
      const demo = item("plugin-demo")!;
      if (demo.kind !== "toggle") throw new Error("toggle expected");
      return demo;
    };
    const failures = TestBed.inject(PluginFailures);
    failures.set("demo", new Error("boom"));
    expect(toggle().description).toBe("The plugin failed: boom");
    expect(toggle().disabled?.()).toBe(false);
    failures.clear("demo");
    expect(toggle().description).toBe("demo 1.0.0");
  });

  it("offers to add a plugin on the desktop (#1947)", () => {
    const add = vi.spyOn(TestBed.inject(PluginState), "add").mockResolvedValue();
    const action = item("plugins-add")!;
    if (action.kind !== "action") throw new Error("action expected");
    void action.run();
    expect(add).toHaveBeenCalledOnce();
  });

  it.each(["ios", "android"])("offers no Add plugin on %s (#1947)", (platform) => {
    document.documentElement.dataset["platform"] = platform;
    try {
      expect(item("plugins-add")).toBeUndefined();
      expect(item("plugins-none")).toBeDefined();
    } finally {
      delete document.documentElement.dataset["platform"];
    }
  });

  const listDemo = async () => {
    vi.spyOn(backend, "pluginsList").mockResolvedValue({
      vault: "/v",
      plugins: [
        {
          id: "demo",
          manifest: null,
          fault: "missing",
          sha256: null,
          enabled: false,
          changed: false,
        },
      ],
    });
    vaultRoot.set("/v");
    await TestBed.inject(PluginState).refresh();
  };

  it("removes a plugin with its action on the desktop (#1948)", async () => {
    await listDemo();
    const remove = vi.spyOn(TestBed.inject(PluginState), "remove").mockResolvedValue();
    const action = item("remove-plugin-demo")!;
    if (action.kind !== "action") throw new Error("action expected");
    void action.run();
    expect(remove).toHaveBeenCalledExactlyOnceWith("demo");
  });

  it.each(["ios", "android"])("offers no Remove on %s (#1948)", async (platform) => {
    await listDemo();
    document.documentElement.dataset["platform"] = platform;
    try {
      expect(item("plugin-demo")).toBeDefined();
      expect(item("remove-plugin-demo")).toBeUndefined();
    } finally {
      delete document.documentElement.dataset["platform"];
    }
  });
});
