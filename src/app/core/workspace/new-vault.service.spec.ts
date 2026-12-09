// @vitest-environment jsdom
import "@angular/compiler";
import { TestBed } from "@angular/core/testing";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn() }));

import { signal } from "@angular/core";
import type { ProfileInfo, ProfileReport } from "../file/backend";
import { DocumentService } from "../file/document.service";
import { setUiLocale } from "../i18n/ui-locale";
import { SettingsService } from "../settings/settings.service";
import { TerminalService } from "../terminal/terminal.service";
import { NewVaultService } from "./new-vault.service";
import { VaultProfilesService } from "./vault-profiles.service";
import { WorkspaceService } from "./workspace.service";

const profile = (id: string, languages: string[], skills: string[] = []): ProfileInfo => ({
  id,
  version: 1,
  name: { en: id },
  description: { en: "" },
  languages,
  skills,
  source: "builtin",
});
const report = (paths: string[]): ProfileReport => ({
  profile: "para",
  version: 1,
  language: "de",
  paths: paths.map((path) => ({ path, status: "created" as const })),
  welcome: "Willkommen.md",
  notices: [],
});

describe("NewVaultService", () => {
  let service: NewVaultService;
  const openFolder = vi.fn();
  const notice = signal<string | null>(null);
  const docOpen = vi.fn();
  const openPreset = vi.fn();
  let supported = true;

  beforeAll(() => TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting()));

  beforeEach(async () => {
    vi.mocked(invoke).mockReset();
    vi.mocked(open).mockReset();
    openFolder.mockReset().mockResolvedValue(undefined);
    docOpen.mockReset().mockResolvedValue(undefined);
    openPreset.mockReset().mockResolvedValue(true);
    notice.set(null);
    supported = true;
    setUiLocale("de");
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        {
          provide: WorkspaceService,
          useValue: { openFolder, notice, vaultRoot: signal<string | null>("/v") },
        },
        { provide: DocumentService, useValue: { open: docOpen } },
        {
          provide: SettingsService,
          useValue: { gitAuthorName: signal(" Ann "), gitAuthorEmail: signal("a@x.y") },
        },
        {
          provide: TerminalService,
          useValue: {
            get supported() {
              return supported;
            },
            openPreset,
          },
        },
      ],
    });
    service = TestBed.inject(NewVaultService);
    vi.mocked(invoke).mockResolvedValueOnce([
      profile("para", ["en", "de"], ["vault-setup", "vault-inbox"]),
      profile("x", ["en"], ["vault-inbox", "x-skill"]),
    ]);
    await service.open();
  });

  it("gives the rules of a fetched profile of the preview (#1246)", () => {
    const fetched = {
      profile: "github.com/a/b/lab",
      repository: "github.com/a/b",
      rules: "## Lab",
    };
    service.preview.set([report([]), { ...report([]), ...fetched }]);
    expect(service.foreignRules()).toEqual([
      { profile: "github.com/a/b/lab", repository: "github.com/a/b", text: "## Lab" },
    ]);
  });

  it("cannot create while the profiles are read again (#1246)", async () => {
    service.folder.set("/n");
    service.selected.set(["para"]);
    service.preview.set([report([])]);
    expect(service.canCreate()).toBe(true);
    vi.mocked(invoke).mockReturnValue(new Promise(() => {}));
    void service.reloadProfiles();
    expect(service.canCreate()).toBe(false);
  });

  it("loads the profiles and starts with nothing chosen", () => {
    expect(service.visible()).toBe(true);
    expect(service.profiles().map((p) => p.id)).toEqual(["para", "x"]);
    expect(service.canCreate()).toBe(false);
  });

  it("reads the profiles again after a copy or a delete and unticks a gone one", async () => {
    vi.mocked(invoke).mockResolvedValue([]);
    await service.toggle("x");
    vi.mocked(invoke).mockImplementation(async (command) =>
      command === "vault_profiles"
        ? [profile("para", ["en"], []), profile("mine", ["en"], [])]
        : [],
    );
    await TestBed.inject(VaultProfilesService).remove("x");
    await vi.waitFor(() => expect(service.profiles().map((p) => p.id)).toEqual(["para", "mine"]));
    expect(service.selected()).toEqual([]);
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
      skillsNote: "installing",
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

  async function ready(): Promise<void> {
    vi.mocked(open).mockResolvedValue("/v");
    vi.mocked(invoke).mockImplementation(async (cmd: string) =>
      cmd === "vault_create_from_profiles" ? [report(["A/"])] : "abc123",
    );
    await service.chooseFolder();
    await service.toggle("para");
    vi.mocked(invoke).mockClear();
  }

  it("creates for real, puts the vault under Git, opens the welcome note and installs the skills", async () => {
    await ready();
    service.remote.set(" https://example.com/v.git ");
    await service.create();
    expect(invoke).toHaveBeenNthCalledWith(1, "vault_create_from_profiles", {
      folder: "/v",
      profiles: ["para"],
      language: "de",
      dryRun: false,
      skillsNote: "installing",
    });
    expect(invoke).toHaveBeenNthCalledWith(2, "vault_init_git", {
      folder: "/v",
      remote: "https://example.com/v.git",
      name: "Ann",
      email: "a@x.y",
    });
    expect(openFolder).toHaveBeenCalledWith("/v", { openDefaultPage: false });
    expect(docOpen).toHaveBeenCalledWith("/v/Willkommen.md");
    expect(openPreset).toHaveBeenCalledTimes(1);
    expect(openPreset.mock.calls[0][0].id).toBe("skills-add:vault-setup,vault-inbox");
    expect(service.visible()).toBe(false);
    expect(notice()).toBeNull();
  });

  it("installs nothing on no and tells the welcome note", async () => {
    await ready();
    service.installSkills.set(false);
    await service.create();
    expect(invoke).toHaveBeenNthCalledWith(
      1,
      "vault_create_from_profiles",
      expect.objectContaining({ skillsNote: "later" }),
    );
    expect(openPreset).not.toHaveBeenCalled();
  });

  it("offers no install without a terminal (iOS) and tells the note to use a computer", async () => {
    supported = false;
    await ready();
    expect(service.canInstallSkills).toBe(false);
    await service.create();
    expect(invoke).toHaveBeenNthCalledWith(
      1,
      "vault_create_from_profiles",
      expect.objectContaining({ skillsNote: "computer" }),
    );
    expect(openPreset).not.toHaveBeenCalled();
  });

  it("the vault still opens with a message when Git fails", async () => {
    await ready();
    vi.mocked(invoke).mockImplementation(async (cmd: string) => {
      if (cmd === "vault_init_git") throw "no git here";
      return [report(["A/"])];
    });
    await service.create();
    expect(openFolder).toHaveBeenCalled();
    expect(docOpen).toHaveBeenCalled();
    expect(notice()).toContain("no git here");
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
    expect(invoke).not.toHaveBeenCalledWith("vault_init_git", expect.anything());
    expect(service.visible()).toBe(true);
    expect(service.error()).toContain("boom");
    expect(service.creating()).toBe(false);
  });
});
