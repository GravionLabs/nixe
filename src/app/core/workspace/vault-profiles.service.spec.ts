// @vitest-environment jsdom
import "@angular/compiler";
import { TestBed } from "@angular/core/testing";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { invoke } from "@tauri-apps/api/core";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/plugin-opener", () => ({ revealItemInDir: vi.fn() }));

import type { ProfileInfo, ProfileReport } from "../file/backend";
import {
  VaultProfilesService,
  profileDescription,
  profileIdProblem,
  profileName,
} from "./vault-profiles.service";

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

  it("raises the revision when a repository is confirmed or removed, not when it is fetched (#1246)", async () => {
    vi.mocked(invoke).mockResolvedValue(undefined);
    await service.addRepository("https://github.com/a/b");
    await service.updateRepository("github.com/a/b");
    await service.discardRepository("github.com/a/b");
    expect(service.revision()).toBe(0);
    await service.confirmRepository("github.com/a/b", "c1");
    await service.removeRepository("github.com/a/b");
    expect(service.revision()).toBe(2);
    expect(vi.mocked(invoke).mock.calls).toEqual([
      ["vault_profile_repository_add", { url: "https://github.com/a/b" }],
      ["vault_profile_repository_update", { id: "github.com/a/b" }],
      ["vault_profile_repository_discard", { id: "github.com/a/b" }],
      ["vault_profile_repository_confirm", { id: "github.com/a/b", commit: "c1" }],
      ["vault_profile_repository_remove", { id: "github.com/a/b" }],
    ]);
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

  it("copies and removes through the core and raises the revision only on success", async () => {
    vi.mocked(invoke).mockResolvedValue(undefined);
    await service.copy("para", "my-para", "My PARA");
    expect(invoke).toHaveBeenLastCalledWith("vault_profile_copy", {
      from: "para",
      id: "my-para",
      name: "My PARA",
    });
    await service.remove("my-para");
    expect(invoke).toHaveBeenLastCalledWith("vault_profile_delete", { id: "my-para" });
    expect(service.revision()).toBe(2);
    vi.mocked(invoke).mockRejectedValue({ code: "unknown", params: {}, detail: "refused" });
    await expect(service.copy("para", "x", "X")).rejects.toMatchObject({ detail: "refused" });
    expect(service.revision()).toBe(2);
  });

  it("shows the folder of an own profile", async () => {
    await service.reveal("/data/profiles", "mine");
    expect(revealItemInDir).toHaveBeenCalledWith("/data/profiles/mine");
  });

  it("refuses an invalid, reserved or taken id", () => {
    const problem = (id: string) => profileIdProblem(id, ["para"], ["mine"]);
    for (const id of ["", "My", "1a", "-a", "a b", "a/b", "a".repeat(65)])
      expect(problem(id), id).toBe("invalid");
    expect(problem("para")).toBe("reserved");
    expect(problem("mine")).toBe("taken");
    expect(problem("my-para")).toBeNull();
  });
});
