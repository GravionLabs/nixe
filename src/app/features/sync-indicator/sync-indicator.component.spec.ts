// @vitest-environment jsdom
import "@angular/compiler";
import { readFileSync } from "node:fs";
import { signal } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { HxButton, HxTooltip } from "@gravionlabs/helix-ui";
import { beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn() }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn() }));

import type { GitStatus } from "../../core/file/backend";
import { ChangesService } from "../../core/git/changes.service";
import { GitService } from "../../core/git/git.service";
import type { SyncState } from "../../core/git/git.service";
import { WorkspaceService } from "../../core/workspace/workspace.service";
import { SyncIndicatorComponent } from "./sync-indicator.component";
import { SyncSheetService } from "./sync-sheet.service";

const dir = "src/app/features/sync-indicator";

const clean: GitStatus = { branch: "main", changes: [], ahead: 0, behind: 0, hasRemote: true };

function render() {
  const status = signal<GitStatus | null>(clean);
  const syncState = signal<SyncState>({ phase: "idle", message: "" });
  const vaultFiles = signal<string[]>(["a.md"]);
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({
    providers: [
      { provide: GitService, useValue: { status, syncState } },
      { provide: WorkspaceService, useValue: { vaultFiles } },
      { provide: ChangesService, useValue: {} },
    ],
  });
  TestBed.overrideComponent(SyncIndicatorComponent, {
    set: {
      imports: [HxButton, HxTooltip],
      templateUrl: undefined,
      styleUrl: undefined,
      template: readFileSync(`${dir}/sync-indicator.component.html`, "utf8"),
    },
  });
  const fixture = TestBed.createComponent(SyncIndicatorComponent);
  const settle = () => fixture.detectChanges();
  settle();
  const button = () => (fixture.nativeElement as HTMLElement).querySelector("button");
  const shown = () => [button()?.dataset["state"], button()?.getAttribute("aria-label")];
  return { settle, button, shown, status, syncState, vaultFiles };
}

describe("SyncIndicatorComponent", () => {
  beforeAll(() => {
    TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting());
  });

  it("shows nothing without a repository", () => {
    const r = render();
    r.status.set(null);
    r.settle();
    expect(r.button()).toBeNull();
  });

  it("names each state in the accessible label of the icon", () => {
    const r = render();
    expect(r.shown()).toEqual(["upToDate", "Sync: Up to date"]);

    r.status.set({ ...clean, changes: [{ path: "a.md", kind: "modified" }] });
    r.settle();
    expect(r.shown()).toEqual(["changes", "Sync: Local changes"]);

    r.status.set({ ...clean, ahead: 1 });
    r.settle();
    expect(r.shown()).toEqual(["changes", "Sync: Local changes"]);

    r.syncState.set({ phase: "syncing", message: "" });
    r.settle();
    expect(r.shown()).toEqual(["syncing", "Sync: Syncing…"]);

    r.syncState.set({ phase: "error", message: "Sync failed" });
    r.settle();
    expect(r.shown()).toEqual(["failed", "Sync: Sync failed"]);
    expect(r.button()!.querySelector("svg")!.getAttribute("aria-hidden")).toBe("true");
  });

  it("shows a conflict while a conflict copy is next to its note", () => {
    const r = render();
    r.vaultFiles.set(["d/a.md", "d/a (conflict 2026-12-01 phone).md"]);
    r.settle();
    expect(r.shown()).toEqual(["conflict", "Sync: Conflict"]);
    r.vaultFiles.set(["d/a.md", ".trash/a (conflict 2026-12-01 phone).md"]);
    r.settle();
    expect(r.shown()).toEqual(["upToDate", "Sync: Up to date"]);
  });

  it("opens the sync sheet with a tap", () => {
    const r = render();
    const sheet = TestBed.inject(SyncSheetService);
    expect(r.button()!.getAttribute("aria-expanded")).toBe("false");
    r.button()!.click();
    r.settle();
    expect(sheet.visible()).toBe(true);
    expect(r.button()!.getAttribute("aria-expanded")).toBe("true");
  });
});
