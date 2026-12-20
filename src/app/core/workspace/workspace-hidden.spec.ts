// @vitest-environment jsdom
import { signal } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { backend } from "../file/backend";
import { DocumentService } from "../file/document.service";
import { parseGlobList } from "../settings/builtin-sections";
import { sanitizeSettings, serializeSettings, loadSettings } from "../settings/settings-core";
import { SettingsService } from "../settings/settings.service";
import { WorkspaceService } from "./workspace.service";

const DEFAULTS = ["CLAUDE.md", "AGENTS.md", "GEMINI.md"];

describe("hidden files settings (#676)", () => {
  it("hides the agent files by default and shows nothing extra", () => {
    const s = sanitizeSettings({});
    expect(s.treeHidden).toEqual(DEFAULTS);
    expect(s.treeShowAll).toBe(false);
  });

  it("keeps the list and the toggle across a restart, also an empty list", () => {
    const stored = sanitizeSettings({ treeHidden: ["*.tmp.md"], treeShowAll: true });
    const { settings } = loadSettings(serializeSettings(stored), null);
    expect(settings.treeHidden).toEqual(["*.tmp.md"]);
    expect(settings.treeShowAll).toBe(true);
    expect(sanitizeSettings({ treeHidden: [] }).treeHidden).toEqual([]);
  });

  it("falls back to the defaults for wrong types", () => {
    const s = sanitizeSettings({ treeHidden: "CLAUDE.md", treeShowAll: "yes" });
    expect(s.treeHidden).toEqual(DEFAULTS);
    expect(s.treeShowAll).toBe(false);
  });

  it("splits the typed list at commas outside braces", () => {
    expect(parseGlobList(" CLAUDE.md, {AGENTS,GEMINI}.md ,, *.local.md")).toEqual([
      "CLAUDE.md",
      "{AGENTS,GEMINI}.md",
      "*.local.md",
    ]);
    expect(parseGlobList("  ")).toEqual([]);
  });
});

describe("WorkspaceService hidden files (#676)", () => {
  let workspace: WorkspaceService;
  let settings: SettingsService;
  const path = signal<string | null>(null);
  const doc = { path, open: vi.fn(), close: vi.fn() };

  const entry = (dir: string, name: string, isDir = false) => ({
    name,
    path: `${dir}/${name}`,
    isDir,
    hasOrder: false,
    modified: 0,
  });
  const names = () => workspace.visible().map((n) => n.name);

  beforeAll(() => {
    TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting());
  });

  beforeEach(async () => {
    localStorage.clear();
    window.matchMedia = vi.fn().mockReturnValue({ matches: false, addEventListener: vi.fn() });
    path.set(null);
    // Stands for `list_dir`: it leaves the listed names out unless all files are shown.
    vi.spyOn(backend, "listDir").mockImplementation(async (dir, filter) => {
      const all =
        dir === "/v"
          ? [entry(dir, "docs", true), entry(dir, "CLAUDE.md"), entry(dir, "a.md")]
          : [entry(dir, "AGENTS.md"), entry(dir, "b.md")];
      if (!filter || filter.showAll) return all;
      return all.filter((e) => !filter.hidden.includes(e.name));
    });
    vi.spyOn(backend, "isFile").mockResolvedValue(false);
    vi.spyOn(backend, "requestFolderAccess").mockResolvedValue(true);
    vi.spyOn(backend, "findVaultRoot").mockImplementation(async (p) => p);
    vi.spyOn(backend, "listVaultFiles").mockResolvedValue(["CLAUDE.md", "a.md"]);
    vi.spyOn(backend, "importObsidianSettings").mockResolvedValue({
      written: [],
      sources: [],
      warnings: [],
    });
    vi.spyOn(backend, "indexStart").mockResolvedValue(undefined as never);
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({ providers: [{ provide: DocumentService, useValue: doc }] });
    settings = TestBed.inject(SettingsService);
    workspace = TestBed.inject(WorkspaceService);
    await workspace.openFolder("/v", { openDefaultPage: false });
  });

  it("lists the tree without the hidden files, the file list keeps them", () => {
    expect(names()).toEqual(["docs", "a.md"]);
    expect(workspace.vaultFiles()).toContain("CLAUDE.md");
  });

  it("shows them with the toggle in open folders too, and hides them again", async () => {
    await workspace.toggle(workspace.visible()[0], true);
    expect(names()).toEqual(["docs", "b.md", "a.md"]);
    await workspace.toggleShowAll();
    expect(settings.treeShowAll()).toBe(true);
    expect(names()).toEqual(["docs", "AGENTS.md", "b.md", "CLAUDE.md", "a.md"]);
    await workspace.toggleShowAll();
    expect(settings.treeShowAll()).toBe(false);
    expect(names()).toEqual(["docs", "b.md", "a.md"]);
  });

  it("follows a list changed in the settings", async () => {
    settings.treeHidden.set(["a.md"]);
    TestBed.tick();
    await vi.waitFor(() => expect(names()).toEqual(["docs", "CLAUDE.md"]));
  });

  it("turns the toggle on to reveal a hidden file in a folder", async () => {
    path.set("/v/docs/AGENTS.md");
    await workspace.revealActive();
    expect(settings.treeShowAll()).toBe(true);
    expect(names()).toContain("AGENTS.md");
    expect(workspace.revealRequest()).toBe(1);
    expect(path()).toBe("/v/docs/AGENTS.md");
    expect(doc.close).not.toHaveBeenCalled();
  });

  it("keeps the toggle off when the revealed file is not hidden", async () => {
    path.set("/v/docs/b.md");
    await workspace.revealActive();
    expect(settings.treeShowAll()).toBe(false);
  });

  it("keeps the toggle off for a file no listing holds, or outside the folder", async () => {
    path.set("/v/missing.md");
    await workspace.revealActive();
    path.set("/elsewhere/CLAUDE.md");
    await workspace.revealActive();
    expect(settings.treeShowAll()).toBe(false);
  });

  it("does not turn the toggle on when a hidden file is only opened", async () => {
    await workspace.reveal("/v/CLAUDE.md");
    expect(settings.treeShowAll()).toBe(false);
    expect(names()).toEqual(["docs", "a.md"]);
  });
});
