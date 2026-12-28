// @vitest-environment jsdom
import "@angular/compiler";
import { TestBed } from "@angular/core/testing";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

import { backend } from "../file/backend";
import { SettingsService } from "./settings.service";

/** What `SettingsService` keeps of the editor's settings across a restart. */
describe("SettingsService editor settings", () => {
  const read = vi.spyOn(backend, "readAppSettings");
  const write = vi.spyOn(backend, "writeAppSettings").mockResolvedValue(undefined);

  beforeAll(() => {
    TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting());
    vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: () => undefined }));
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

  it("shows no line numbers by default and keeps them on across a restart (#1988)", async () => {
    TestBed.resetTestingModule();
    localStorage.clear();
    read.mockResolvedValue(JSON.stringify({}));
    const first = TestBed.inject(SettingsService);
    await first.load();
    expect(first.lineNumbers()).toBe(false);
    first.lineNumbers.set(true);
    TestBed.tick();
    await vi.waitFor(() => expect(write.mock.calls.at(-1)?.[0]).toMatch(/"lineNumbers":\s*true/));
    read.mockResolvedValue(write.mock.calls.at(-1)![0]);
    TestBed.resetTestingModule();
    localStorage.clear();
    const second = TestBed.inject(SettingsService);
    await second.load();
    expect(second.lineNumbers()).toBe(true);
  });
});
