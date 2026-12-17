// @vitest-environment jsdom
import "@angular/compiler";
import { TestBed } from "@angular/core/testing";
import { HxTheme } from "@gravionlabs/helix-ui";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

import { backend } from "../file/backend";
import { SettingsService } from "../settings/settings.service";
import type { CssFile } from "./appearance-core";
import { AppearanceService } from "./appearance.service";

const file = (name: string, css: string, modified = 1): CssFile => ({ name, css, modified });
const text = (id: string) => document.getElementById(id)?.textContent ?? null;

describe("AppearanceService", () => {
  let themes: CssFile[];
  let snippets: CssFile[];
  let service: AppearanceService;
  let settings: SettingsService;

  beforeAll(() => TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting()));

  beforeEach(() => {
    themes = [file("sepia", ":root{--x:1}")];
    snippets = [file("wide", "a{}"), file("round", "b{}")];
    vi.spyOn(backend, "readAppearance").mockImplementation(async (kind) =>
      kind === "themes" ? themes : snippets,
    );
    vi.spyOn(backend, "appearanceDir").mockResolvedValue("/cfg");
    vi.spyOn(backend, "writeAppSettings").mockResolvedValue(undefined);
    localStorage.clear();
    document.head.innerHTML = "";
    window.matchMedia = (() => ({
      matches: false,
      addEventListener: () => undefined,
    })) as unknown as typeof window.matchMedia;
    TestBed.resetTestingModule();
    service = TestBed.inject(AppearanceService);
    settings = TestBed.inject(SettingsService);
  });

  afterEach(() => {
    service.stop();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("sets the mobile class on a narrow viewport and drops it on a wide one", async () => {
    let listener: (e: { matches: boolean }) => void = () => undefined;
    window.matchMedia = (() => ({
      matches: true,
      addEventListener: (_: string, l: typeof listener) => (listener = l),
    })) as unknown as typeof window.matchMedia;
    TestBed.resetTestingModule();
    const narrow = TestBed.inject(AppearanceService);
    TestBed.tick();
    expect(document.documentElement.classList.contains("nixe-mobile")).toBe(true);
    listener({ matches: false });
    TestBed.tick();
    expect(document.documentElement.classList.contains("nixe-mobile")).toBe(false);
    narrow.stop();
  });

  it("keeps the desktop sizes on a wide viewport", () => {
    TestBed.tick();
    expect(service.mobile()).toBe(false);
    expect(document.documentElement.classList.contains("nixe-mobile")).toBe(false);
    expect(document.getElementById("nixe-overrides")).toBeNull();
  });

  it("lists the themes and snippets and the folder", async () => {
    await service.start();
    expect(service.themes().map((t) => t.name)).toEqual(["sepia"]);
    expect(service.snippets().map((t) => t.name)).toEqual(["wide", "round"]);
    expect(service.folder()).toBe("/cfg");
  });

  it("applies the chosen theme live and removes it for none", async () => {
    await service.start();
    TestBed.tick();
    expect(text("nixe-theme")).toBeNull();
    settings.appearanceTheme.set("sepia");
    TestBed.tick();
    expect(text("nixe-theme")).toBe(":root{--x:1}");
    settings.appearanceTheme.set("");
    TestBed.tick();
    expect(document.getElementById("nixe-theme")).toBeNull();
  });

  it("applies only the enabled snippets and switches them one by one", async () => {
    await service.start();
    settings.snippets.set(["round"]);
    TestBed.tick();
    expect(text("nixe-snippets")).toBe("b{}");
    settings.snippets.set(["wide", "round"]);
    TestBed.tick();
    expect(text("nixe-snippets")).toBe("a{}\nb{}");
    settings.snippets.set([]);
    TestBed.tick();
    expect(document.getElementById("nixe-snippets")).toBeNull();
  });

  it("applies the accent color and the fonts", async () => {
    await service.start();
    settings.accentColor.set("#112233");
    settings.fontText.set("Inter");
    TestBed.tick();
    expect(text("nixe-overrides")).toContain("--nixe-accent:#112233");
    expect(text("nixe-overrides")).toContain("--nixe-font-text:Inter");
  });

  it("switches the reading width token off and on", () => {
    settings.limitReadingWidth.set(false);
    TestBed.tick();
    expect(text("nixe-overrides")).toContain("--nixe-content-width:none");
    settings.limitReadingWidth.set(true);
    TestBed.tick();
    expect(document.getElementById("nixe-overrides")).toBeNull();
  });

  it("reloads a snippet when its file changes", async () => {
    vi.useFakeTimers();
    await service.start();
    settings.snippets.set(["wide"]);
    TestBed.tick();
    expect(text("nixe-snippets")).toBe("a{}");
    snippets = [file("wide", "a{color:red}", 2), file("round", "b{}")];
    await vi.advanceTimersByTimeAsync(2100);
    TestBed.tick();
    expect(text("nixe-snippets")).toBe("a{color:red}");
  });

  describe("system bars", () => {
    const start = (userAgent: string) => {
      vi.spyOn(navigator, "userAgent", "get").mockReturnValue(userAgent);
      const style = vi.spyOn(backend, "setSystemBarStyle").mockResolvedValue(undefined);
      TestBed.resetTestingModule();
      TestBed.inject(AppearanceService);
      const theme = TestBed.inject(HxTheme);
      return { style, theme };
    };

    it("sets the effective dark state on Android, at the start and on every change", () => {
      const { style, theme } = start("Mozilla/5.0 (Linux; Android 16; Pixel 9)");
      theme.setMode("dark");
      TestBed.tick();
      expect(style).toHaveBeenLastCalledWith(true);
      theme.setMode("light");
      TestBed.tick();
      expect(style).toHaveBeenLastCalledWith(false);
    });

    it("keeps running when the command fails", () => {
      const { style, theme } = start("Mozilla/5.0 (Linux; Android 16; Pixel 9)");
      style.mockRejectedValue("not registered");
      theme.setMode("dark");
      TestBed.tick();
      expect(style).toHaveBeenLastCalledWith(true);
    });

    it.each([
      "Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X)",
      "Mozilla/5.0 (X11; Linux x86_64)",
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64)",
    ])("does not call the command on %s", (userAgent) => {
      const { style, theme } = start(userAgent);
      theme.setMode("dark");
      TestBed.tick();
      expect(style).not.toHaveBeenCalled();
    });
  });

  it("reports an unreadable folder", async () => {
    vi.spyOn(backend, "readAppearance").mockRejectedValue("denied");
    await service.refresh();
    expect(service.error()).toBe("denied");
  });
});
