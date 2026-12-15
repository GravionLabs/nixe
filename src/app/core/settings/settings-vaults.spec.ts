// @vitest-environment jsdom
import "@angular/compiler";
import { TestBed } from "@angular/core/testing";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

import { SettingsService } from "./settings.service";

/** What `SettingsService` keeps per vault follows the recent list and a moved vault. */
describe("SettingsService per vault", () => {
  let settings: SettingsService;

  beforeAll(() => TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting()));

  beforeEach(() => {
    localStorage.clear();
    vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: () => undefined }));
    TestBed.resetTestingModule();
    settings = TestBed.inject(SettingsService);
    settings.noteVaultOpened("/v");
    settings.noteVaultOpened("/w");
  });

  it("keeps the recent notes of the recent vaults only and moves them with a vault (#1407)", () => {
    settings.recentNotes.set({ "/v": ["a.md"], "/w": ["b.md"], "/gone": ["c.md"] });
    settings.noteVaultOpened("/w");
    expect(settings.recentNotes()).toEqual({ "/v": ["a.md"], "/w": ["b.md"] });
    settings.moveVault("/v", "/u");
    expect(settings.recentNotes()).toEqual({ "/u": ["a.md"], "/w": ["b.md"] });
    settings.forgetVault("/w");
    expect(settings.recentNotes()).toEqual({ "/u": ["a.md"] });
  });

  it("keeps the graph choices of the recent vaults only and moves them with a vault (#1476)", () => {
    settings.graphChoices.set({ "/v": { local: true }, "/w": { depth: 2 }, "/gone": {} });
    settings.noteVaultOpened("/w");
    expect(settings.graphChoices()).toEqual({ "/v": { local: true }, "/w": { depth: 2 } });
    settings.moveVault("/v", "/u");
    expect(settings.graphChoices()).toEqual({ "/u": { local: true }, "/w": { depth: 2 } });
    settings.forgetVault("/w");
    expect(settings.graphChoices()).toEqual({ "/u": { local: true } });
  });
});
