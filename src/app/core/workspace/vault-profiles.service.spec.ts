// @vitest-environment jsdom
import "@angular/compiler";
import { TestBed } from "@angular/core/testing";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { invoke } from "@tauri-apps/api/core";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

import type { ProfileInfo, ProfileReport } from "../file/backend";
import { VaultProfilesService, profileDescription, profileName } from "./vault-profiles.service";

const info: ProfileInfo = {
  id: "school",
  version: 1,
  name: { en: "School", de: "Schule" },
  description: { en: "For pupils" },
  languages: ["en", "de"],
  skills: ["vault-setup"],
  source: "builtin",
};

const report: ProfileReport = {
  profile: "school",
  version: 1,
  language: "en",
  paths: [{ path: "Inbox/", status: "created" }],
  notices: [],
};

describe("VaultProfilesService", () => {
  let service: VaultProfilesService;

  beforeAll(() => TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting()));

  beforeEach(() => {
    vi.mocked(invoke).mockReset();
    TestBed.resetTestingModule();
    service = TestBed.inject(VaultProfilesService);
  });

  it("lists the profiles through vault_profiles", async () => {
    vi.mocked(invoke).mockResolvedValue([info]);
    expect(await service.list()).toEqual([info]);
    expect(invoke).toHaveBeenCalledWith("vault_profiles");
  });

  it("previews with dryRun and applies without", async () => {
    vi.mocked(invoke).mockResolvedValue([report]);
    expect(await service.preview("/v", ["school", "para"], "de")).toEqual([report]);
    expect(invoke).toHaveBeenLastCalledWith("vault_apply_profile", {
      folder: "/v",
      profiles: ["school", "para"],
      language: "de",
      dryRun: true,
    });
    await service.apply("/v", ["school"], null);
    expect(invoke).toHaveBeenLastCalledWith("vault_apply_profile", {
      folder: "/v",
      profiles: ["school"],
      language: null,
      dryRun: false,
    });
  });

  it("passes the refusal of the engine on", async () => {
    vi.mocked(invoke).mockRejectedValue({ code: "unknown", params: {}, detail: "refused" });
    await expect(service.apply("/v", ["school"], "en")).rejects.toMatchObject({
      detail: "refused",
    });
  });

  it("names a profile in the language, else English", () => {
    expect(profileName(info, "de")).toBe("Schule");
    expect(profileName(info, "fr")).toBe("School");
    expect(profileDescription(info, "de")).toBe("For pupils");
    expect(profileName({ ...info, name: {} }, "de")).toBe("school");
  });
});
