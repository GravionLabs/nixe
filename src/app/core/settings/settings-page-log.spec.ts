// @vitest-environment jsdom
// The log actions of the About page as `SettingsPageService` registers it (#2013).
import "@angular/compiler";
import { signal } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { provideHxAppInfo, HxSettingsRegistry, provideHxSettings } from "@gravionlabs/helix-app";
import type { HxSettingItem } from "@gravionlabs/helix-app";
import { provideHxTheme } from "@gravionlabs/helix-ui";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { LogActionsService } from "../log/log-actions.service";
import { MobileShellService } from "../shell/mobile-shell.service";
import { WorkspaceService } from "../workspace/workspace.service";
import { SettingsPageService } from "./settings-page.service";
import { HX_SETTINGS_OPTIONS } from "./settings-options";

describe("settings page: log", () => {
  beforeAll(() => TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting()));

  beforeEach(() => {
    window.matchMedia = (() => ({
      matches: false,
      addEventListener: () => undefined,
    })) as unknown as typeof window.matchMedia;
    localStorage.clear();
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        {
          provide: WorkspaceService,
          useValue: { vaultRoot: signal(null), inboxRole: signal(null) },
        },
        provideHxAppInfo({ version: "1.4.0" }),
        provideHxTheme({ storageKey: null }),
        provideHxSettings(HX_SETTINGS_OPTIONS),
      ],
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    Reflect.deleteProperty(navigator, "share");
    Reflect.deleteProperty(window, "__TAURI_INTERNALS__");
  });

  /** The app on a device of `userAgent`, with or without `navigator.share`. */
  const start = (userAgent = navigator.userAgent, share?: () => Promise<void>): void => {
    vi.spyOn(navigator, "userAgent", "get").mockReturnValue(userAgent);
    Object.defineProperty(window, "__TAURI_INTERNALS__", { value: {}, configurable: true });
    if (share) Object.defineProperty(navigator, "share", { value: share, configurable: true });
    TestBed.inject(SettingsPageService);
  };

  const item = (id: string): HxSettingItem | undefined =>
    TestBed.inject(HxSettingsRegistry)
      .groups()
      .flatMap((group) => group.pages)
      .flatMap((page) => page.sections())
      .flatMap((section) => section.items)
      .find((i) => i.id === id);

  const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15";
  const ANDROID = "Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36";
  const MAC = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15";

  it("offers Share log on the iPhone and shares the log (#2014)", () => {
    start(IPHONE, () => Promise.resolve());
    TestBed.inject(MobileShellService).active.set(true);
    const share = vi.spyOn(TestBed.inject(LogActionsService), "share").mockResolvedValue();
    const action = item("share-log")!;
    if (action.kind !== "action") throw new Error("action expected");
    void action.run();
    expect(share).toHaveBeenCalledOnce();
  });

  it.each([
    ["on Android", ANDROID, true],
    ["on the desktop", MAC, true],
    ["on an iPhone without navigator.share", IPHONE, false],
  ])("offers no Share log %s (#2014)", (_, userAgent, canShare) => {
    start(userAgent, canShare ? () => Promise.resolve() : undefined);
    TestBed.inject(MobileShellService).active.set(userAgent !== MAC);
    expect(item("licenses")).toBeDefined();
    expect(item("share-log")).toBeUndefined();
  });

  it("offers the log actions in About while the phone shell shows", () => {
    start();
    const logs = TestBed.inject(LogActionsService);
    logs.folder.set("/logs");
    const show = vi.spyOn(logs, "show").mockImplementation(() => {});
    const copy = vi.spyOn(logs, "copy").mockResolvedValue();
    expect(item("show-log")).toBeUndefined();

    TestBed.inject(MobileShellService).active.set(true);
    expect(item("log-folder")).toBeUndefined();
    for (const id of ["show-log", "copy-log"]) {
      const action = item(id)!;
      if (action.kind !== "action") throw new Error("action expected");
      void action.run();
    }
    expect(show).toHaveBeenCalledOnce();
    expect(copy).toHaveBeenCalledOnce();
  });
});
