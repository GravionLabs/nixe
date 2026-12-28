// @vitest-environment jsdom
import "@angular/compiler";
import { signal } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { HxUpdateService } from "@gravionlabs/helix-app";
import { HxMessageService } from "@gravionlabs/helix-ui";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const releaseNotes = vi.hoisted(() => vi.fn());
vi.mock("../file/backend", () => ({ backend: { releaseNotes } }));

import { SettingsService } from "../settings/settings.service";
import { ReleaseNotesService } from "./release-notes.service";

describe("ReleaseNotesService (#1990)", () => {
  const add = vi.fn();
  const lastSeenVersion = signal("");

  beforeAll(() => TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting()));

  beforeEach(() => {
    add.mockReset();
    releaseNotes.mockReset().mockResolvedValue([]);
    lastSeenVersion.set("");
  });

  /** One start of the app in `version`. */
  function start(version: string): ReleaseNotesService {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        { provide: SettingsService, useValue: { lastSeenVersion } },
        { provide: HxMessageService, useValue: { add } },
        { provide: HxUpdateService, useValue: { version } },
      ],
    });
    const service = TestBed.inject(ReleaseNotesService);
    service.announce();
    return service;
  }

  it("shows nothing on a first install and stores the version", () => {
    start("1.2.0");
    expect(add).not.toHaveBeenCalled();
    expect(lastSeenVersion()).toBe("1.2.0");
  });

  it("tells once per update, with the new version and What's new from GitHub", () => {
    lastSeenVersion.set("1.2.0");
    start("1.3.0").announce();
    start("1.3.0");
    expect(add).toHaveBeenCalledOnce();
    expect(add.mock.calls[0][0]).toMatchObject({
      summary: "Nixe was updated to 1.3.0",
      action: { label: "What's new (from GitHub)" },
    });
    expect(lastSeenVersion()).toBe("1.3.0");

    start("1.4.0");
    expect(add).toHaveBeenCalledTimes(2);
  });

  it("stores an older version without a notice", () => {
    lastSeenVersion.set("1.3.0");
    start("1.2.0");
    expect(add).not.toHaveBeenCalled();
    expect(lastSeenVersion()).toBe("1.2.0");
  });

  it("keeps the stored version when the running one is unknown", () => {
    lastSeenVersion.set("1.2.0");
    start("");
    expect(add).not.toHaveBeenCalled();
    expect(lastSeenVersion()).toBe("1.2.0");
  });

  it("asks for nothing before What's new, then for the versions after the one seen", async () => {
    lastSeenVersion.set("1.2.0");
    const notes = [{ version: "1.3.0", notes: "- new" }];
    releaseNotes.mockResolvedValue(notes);
    const service = start("1.3.0");
    expect(releaseNotes).not.toHaveBeenCalled();
    expect(service.view()).toBeNull();

    add.mock.calls[0][0].action.run();
    expect(releaseNotes).toHaveBeenCalledExactlyOnceWith("1.2.0");
    expect(service.view()).toEqual({ status: "loading" });
    await vi.waitFor(() => expect(service.view()).toEqual({ status: "loaded", notes }));
  });

  it("says that a request failed", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    releaseNotes.mockRejectedValue("network: offline");
    const service = start("1.3.0");
    await service.show();
    expect(releaseNotes).toHaveBeenCalledWith(null);
    expect(service.view()).toEqual({ status: "failed" });
  });

  it("stays closed when the answer comes after it was closed", async () => {
    let answer: (notes: never[]) => void = () => undefined;
    releaseNotes.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    const service = start("1.3.0");
    const shown = service.show();
    service.close();
    answer([]);
    await shown;
    expect(service.view()).toBeNull();
  });
});
