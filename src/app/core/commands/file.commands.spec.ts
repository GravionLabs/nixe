// @vitest-environment jsdom
import "@angular/compiler";
import { signal } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { HxUpdateService } from "@gravionlabs/helix-app";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { LinkActionsService } from "../../features/links/link-actions.service";
import { LinksViewService } from "../../features/links/links-view.service";
import { DailyService } from "../daily/daily.service";
import { EditorService } from "../editor/editor.service";
import { PhotoInboxService } from "../editor/photo-inbox.service";
import { backend } from "../file/backend";
import { DocumentService } from "../file/document.service";
import { CloneService } from "../git/clone.service";
import { NewLinkService } from "../links/new-link.service";
import { SettingsPageService } from "../settings/settings-page.service";
import { AppActionsService } from "../shell/app-actions.service";
import { TabsService } from "../tabs/tabs.service";
import { NewVaultService } from "../workspace/new-vault.service";
import { VaultOpsService } from "../workspace/vault-ops.service";
import { VaultProfilesService } from "../workspace/vault-profiles.service";
import { VaultUndoService } from "../workspace/vault-undo.service";
import type { TreeNode } from "../workspace/workspace.service";
import { WorkspaceService } from "../workspace/workspace.service";
import { WorkspacesService } from "../workspace/workspaces.service";
import { fileCommands } from "./file.commands";
import type { PaletteChoice } from "./palette.service";
import { PaletteService } from "./palette.service";

beforeAll(() => {
  TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting());
});

// The commands only capture these services; "Move file to…" uses none of them.
const STUBBED = [
  EditorService,
  TabsService,
  PhotoInboxService,
  DailyService,
  SettingsPageService,
  HxUpdateService,
  CloneService,
  NewVaultService,
  VaultProfilesService,
  VaultUndoService,
  LinkActionsService,
  NewLinkService,
  LinksViewService,
];

const path = signal<string | null>(null);
const vaultRoot = signal<string | null>("/v");
const extraRoots = signal<Pick<TreeNode, "dirPath">[]>([]);
const choose = vi.fn<(choices: PaletteChoice[], title: string) => void>();
const move = vi.fn<VaultOpsService["move"]>();
const errors: unknown[] = [];

const command = () =>
  TestBed.runInInjectionContext(fileCommands).find((c) => c.id === "move-file-to")!;

/** Runs the command and returns what the chooser lists. */
async function chooser() {
  void command().run();
  await vi.waitFor(() => expect(choose).toHaveBeenCalled());
  const [choices] = choose.mock.calls[0];
  return {
    offered: choices.filter((c) => !c.current).map((c) => c.label),
    pick: (label: string) => choices.find((c) => c.label === label)!.run(),
  };
}

beforeEach(() => {
  vi.restoreAllMocks();
  vi.clearAllMocks();
  errors.length = 0;
  path.set("/v/a/note.md");
  vaultRoot.set("/v");
  extraRoots.set([]);
  move.mockResolvedValue([]);
  vi.spyOn(backend, "listFolders").mockResolvedValue(["a", "a/b", "c"]);
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({
    providers: [
      ...STUBBED.map((token) => ({ provide: token, useValue: {} })),
      { provide: DocumentService, useValue: { path } },
      { provide: WorkspaceService, useValue: { vaultRoot, extraRoots } },
      { provide: WorkspacesService, useValue: { rootName: () => "Other" } },
      { provide: PaletteService, useValue: { choose } },
      { provide: VaultOpsService, useValue: { move } },
      {
        provide: AppActionsService,
        useValue: {
          run: (action: () => Promise<unknown>) => action().catch((e) => errors.push(e)),
        },
      },
    ],
  });
});

describe("the move-file-to command (#1944)", () => {
  it("has no default shortcut and needs a note below a root", () => {
    expect(command().shortcut).toBeUndefined();
    expect(command().when?.()).toBe(true);
    path.set(null);
    expect(command().when?.()).toBe(false);
    path.set("/elsewhere/note.md");
    expect(command().when?.()).toBe(false);
  });

  it("moves the note of the active tab to the chosen folder", async () => {
    const { offered, pick } = await chooser();
    // The folder the note is in is not offered.
    expect(offered).toEqual(["/ (vault root)", "a/b", "c"]);
    expect(choose.mock.calls[0][1]).toBe("Move note.md to…");
    await pick("c");
    expect(move).toHaveBeenCalledWith(["/v/a/note.md"], "/v/c");
    await pick("/ (vault root)");
    expect(move).toHaveBeenLastCalledWith(["/v/a/note.md"], "/v");
  });

  it("stays in the further root of the workspace that holds the note", async () => {
    extraRoots.set([{ dirPath: "/other" }]);
    path.set("/other/note.md");
    const { offered, pick } = await chooser();
    expect(backend.listFolders).toHaveBeenCalledWith("/other");
    expect(offered).toEqual(["a", "a/b", "c"]);
    await pick("c");
    expect(move).toHaveBeenCalledWith(["/other/note.md"], "/other/c");
  });

  it("reports a refused move", async () => {
    move.mockRejectedValue(new Error("Not moved: note.md already exists in c."));
    const { pick } = await chooser();
    await pick("c");
    expect(String(errors[0])).toContain("already exists");
  });
});
