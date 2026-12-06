// @vitest-environment jsdom
import "@angular/compiler";
import { TestBed } from "@angular/core/testing";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn() }));

import type { ProfileInfo, ProfileReport } from "../file/backend";
import { setUiLocale } from "../i18n/ui-locale";
import { NewVaultService } from "./new-vault.service";
import { WorkspaceService } from "./workspace.service";

const profile = (id: string, languages: string[]): ProfileInfo => ({
  id,
  version: 1,
  name: { en: id },
  description: { en: "" },
  languages,
  skills: [],
});
const report = (paths: string[]): ProfileReport => ({
  profile: "para",
  version: 1,
  language: "de",
  paths: paths.map((path) => ({ path, status: "created" as const })),
  notices: [],
});

describe("NewVaultService", () => {
  let service: NewVaultService;
  const openFolder = vi.fn();

  beforeAll(() => TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting()));

  beforeEach(async () => {
    vi.mocked(invoke).mockReset();
    vi.mocked(open).mockReset();
    openFolder.mockReset().mockResolvedValue(undefined);
    setUiLocale("de");
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [{ provide: WorkspaceService, useValue: { openFolder } }],
    });
    service = TestBed.inject(NewVaultService);
    vi.mocked(invoke).mockResolvedValueOnce([profile("para", ["en", "de"]), profile("x", ["en"])]);
    await service.open();
  });

  it("loads the profiles and starts with nothing chosen", () => {
    expect(service.visible()).toBe(true);
    expect(service.profiles().map((p) => p.id)).toEqual(["para", "x"]);
    expect(service.canCreate()).toBe(false);
  });

  it("defaults the language to the UI language when a chosen profile has it, else English", async () => {
    vi.mocked(invoke).mockResolvedValue([]);
    await service.toggle("x");
    expect(service.language()).toBe("en");
    await service.toggle("para");
    expect(service.language()).toBe("de");
    await service.setLanguage("en");
    expect(service.language()).toBe("en");
  });

  it("plans with a dry run once the folder and a profile are there", async () => {
    vi.mocked(open).mockResolvedValue("/v");
    vi.mocked(invoke).mockResolvedValue([report(["Projekte/", "Projekte/"])]);
    await service.chooseFolder();
    expect(invoke).toHaveBeenCalledTimes(1);
    await service.toggle("para");
    expect(invoke).toHaveBeenLastCalledWith("vault_create_from_profiles", {
      folder: "/v",
      profiles: ["para"],
      language: "de",
      dryRun: true,
    });
    expect(service.previewPaths()).toEqual(["Projekte/"]);
    expect(service.canCreate()).toBe(true);
  });

  it("shows the refusal of a folder that is not empty and cannot create", async () => {
    vi.mocked(open).mockResolvedValue("/full");
    vi.mocked(invoke).mockRejectedValue("/full is not empty: choose an empty or a new folder");
    await service.chooseFolder();
    await service.toggle("para");
    expect(service.error()).toContain("not empty");
    expect(service.canCreate()).toBe(false);
  });

  it("creates for real and opens the vault", async () => {
    vi.mocked(open).mockResolvedValue("/v");
    vi.mocked(invoke).mockResolvedValue([report(["A/"])]);
    await service.chooseFolder();
    await service.toggle("para");
    await service.create();
    expect(invoke).toHaveBeenLastCalledWith("vault_create_from_profiles", {
      folder: "/v",
      profiles: ["para"],
      language: "de",
      dryRun: false,
    });
    expect(openFolder).toHaveBeenCalledWith("/v");
    expect(service.visible()).toBe(false);
  });

  it("keeps the dialog open with the error when creating fails, and opens nothing", async () => {
    vi.mocked(open).mockResolvedValue("/v");
    await service.chooseFolder();
    vi.mocked(invoke).mockResolvedValueOnce([report(["A/"])]);
    await service.toggle("para");
    vi.mocked(invoke).mockRejectedValueOnce("refused: boom");
    await service.create();
    expect(openFolder).not.toHaveBeenCalled();
    expect(service.visible()).toBe(true);
    expect(service.error()).toContain("boom");
    expect(service.creating()).toBe(false);
  });
});
