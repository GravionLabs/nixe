// @vitest-environment jsdom
import "@angular/compiler";
import { readFileSync } from "node:fs";
import { signal } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { HxButton, HxDrawer, HxList, HxListRow } from "@gravionlabs/helix-ui";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn() }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn() }));

import { CommandRegistry } from "../../core/commands/command-registry";
import type { GitChange, GitStatus } from "../../core/file/backend";
import { DocumentService } from "../../core/file/document.service";
import { ChangesService } from "../../core/git/changes.service";
import { GitService } from "../../core/git/git.service";
import type { SyncState, TokenPrompt } from "../../core/git/git.service";
import { SettingsPageService } from "../../core/settings/settings-page.service";
import { WorkspaceService } from "../../core/workspace/workspace.service";
import { NoteTitleComponent } from "../../shared/panel/note-title.component";
import { SyncSheetComponent } from "./sync-sheet.component";
import { SyncSheetService } from "./sync-sheet.service";

const dir = "src/app/features/sync-indicator";

const clean: GitStatus = { branch: "main", changes: [], ahead: 0, behind: 0, hasRemote: true };

function render() {
  const status = signal<GitStatus | null>(clean);
  const syncState = signal<SyncState>({ phase: "idle", message: "" });
  const lastSynced = signal<number | null>(null);
  const tokenPrompt = signal<TokenPrompt | null>(null);
  const tokenStored = signal(true);
  const sync = vi.fn().mockResolvedValue(undefined);
  const pulled = signal<GitChange[]>([]);
  const vaultFiles = signal<string[]>(["a.md"]);
  const path = signal<string | null>("/vault/a.md");
  const openNote = vi.fn().mockResolvedValue(undefined);
  const select = vi.fn();
  const execute = vi.fn();
  const failed = vi.fn();
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({
    providers: [
      {
        provide: GitService,
        useValue: { status, syncState, lastSynced, tokenPrompt, tokenStored, sync },
      },
      { provide: ChangesService, useValue: { pulled } },
      { provide: DocumentService, useValue: { path, open: openNote } },
      { provide: WorkspaceService, useValue: { vaultRoot: signal("/vault"), vaultFiles } },
      { provide: SettingsPageService, useValue: { select } },
      { provide: CommandRegistry, useValue: { execute } },
    ],
  });
  TestBed.overrideComponent(SyncSheetComponent, {
    set: {
      imports: [HxButton, HxDrawer, HxList, HxListRow, NoteTitleComponent],
      templateUrl: undefined,
      styleUrl: undefined,
      template: readFileSync(`${dir}/sync-sheet.component.html`, "utf8"),
    },
  });
  const fixture = TestBed.createComponent(SyncSheetComponent);
  fixture.componentInstance.failed.subscribe(failed);
  const settle = () => {
    // The drawer opens from an effect once its template is there.
    fixture.detectChanges();
    TestBed.tick();
    fixture.detectChanges();
  };
  settle();
  const sheet = TestBed.inject(SyncSheetService);
  const open = () => {
    sheet.open();
    settle();
  };
  const q = <T extends HTMLElement = HTMLElement>(s: string) => document.querySelector<T>(s);
  const text = (s: string) => q(s)?.textContent!.replace(/\s+/g, " ").trim();
  const rows = () => [...document.querySelectorAll<HTMLButtonElement>(".changed-note")];
  return {
    fixture,
    sheet,
    settle,
    open,
    q,
    text,
    rows,
    status,
    syncState,
    lastSynced,
    tokenPrompt,
    tokenStored,
    sync,
    pulled,
    vaultFiles,
    path,
    openNote,
    select,
    execute,
    failed,
  };
}

describe("SyncSheetComponent", () => {
  beforeAll(() => {
    TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting());
  });
  beforeEach(() => {
    document.body.innerHTML = "";
  });

  it("is a drawer from the bottom that is closed at first", () => {
    const r = render();
    expect(r.q(".sync-sheet")).toBeNull();
    r.open();
    expect(r.q(".hx-drawer-panel-bottom.sync-sheet")).not.toBeNull();
  });

  it("shows the state and the last sync", () => {
    const r = render();
    r.open();
    expect(r.text(".state")).toBe("Up to date");
    expect(r.q(".detail")).toBeNull();
    expect(r.text(".last-sync")).toBe("No sync since the app started");
    r.lastSynced.set(Date.now() - 5 * 60_000);
    r.status.set({ ...clean, changes: [{ path: "a.md", kind: "modified" }] });
    r.settle();
    expect(r.text(".state")).toBe("Local changes");
    expect(r.text(".detail")).toBe("1 change not saved yet");
    expect(r.text(".last-sync")).toBe("Last sync: 5 minutes ago");
  });

  it("counts the notes in conflict", () => {
    const r = render();
    r.vaultFiles.set(["a.md", "a (conflict 2026-12-01 phone).md"]);
    r.open();
    expect(r.text(".state")).toBe("Conflict");
    expect(r.text(".detail")).toBe("1 note was changed in two places");
  });

  it('syncs with "Sync now", which waits while a sync runs', () => {
    const r = render();
    r.open();
    const button = () => r.q<HTMLButtonElement>("button.sync-now")!;
    expect(button().textContent!.trim()).toBe("Sync now");
    button().click();
    expect(r.sync).toHaveBeenCalledOnce();
    r.syncState.set({ phase: "syncing", message: "" });
    r.settle();
    expect(button().disabled).toBe(true);
  });

  it("offers no sync without a remote", () => {
    const r = render();
    r.status.set({ ...clean, hasRemote: false });
    r.open();
    expect(r.q<HTMLButtonElement>("button.sync-now")!.disabled).toBe(true);
  });

  it("shows why a sync failed", () => {
    const r = render();
    r.syncState.set({ phase: "error", message: "Sync failed: no network" });
    r.open();
    expect(r.text(".error")).toBe("Sync failed: no network");
  });

  it("leads to the sync settings when a token is wanted", () => {
    const r = render();
    r.open();
    expect(r.q(".token-notice")).toBeNull();
    r.tokenPrompt.set({ reason: "required", host: "github.com" });
    r.settle();
    expect(r.text(".token-notice")).toContain("GitHub needs an access token.");
    r.q("button.sync-settings")!.click();
    r.settle();
    expect(r.select).toHaveBeenCalledWith("sync");
    expect(r.execute).toHaveBeenCalledWith("open-settings");
    expect(r.sheet.visible()).toBe(false);
  });

  it("lists the notes the last sync changed and opens one", async () => {
    const r = render();
    r.open();
    expect(r.q(".heading")).toBeNull();
    r.pulled.set([
      { path: "d/New.md", kind: "added" },
      { path: "Gone.md", kind: "deleted" },
    ]);
    r.settle();
    expect(r.text(".heading")).toBe("Changed by the last sync");
    const [added, gone] = r.rows();
    expect(added!.textContent).toContain("New");
    expect(added!.getAttribute("aria-label")).toBe("Open New");
    expect(gone!.disabled).toBe(true);
    added!.click();
    await r.fixture.whenStable();
    expect(r.openNote).toHaveBeenCalledWith("/vault/d/New.md");
    expect(r.sheet.visible()).toBe(false);
  });

  it("reports a note that cannot be opened", async () => {
    const r = render();
    r.pulled.set([{ path: "a.md", kind: "modified" }]);
    r.openNote.mockRejectedValue("boom");
    r.open();
    r.rows()[0]!.click();
    await r.fixture.whenStable();
    expect(r.failed).toHaveBeenCalledWith("boom");
  });

  it("closes when another note opens, without a repository and when destroyed", () => {
    const r = render();
    r.open();
    r.path.set("/vault/b.md");
    r.settle();
    expect(r.sheet.visible()).toBe(false);
    r.open();
    r.status.set(null);
    r.settle();
    expect(r.sheet.visible()).toBe(false);
    r.status.set(clean);
    r.open();
    r.fixture.destroy();
    expect(r.sheet.visible()).toBe(false);
  });
});
