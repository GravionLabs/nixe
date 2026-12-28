// @vitest-environment jsdom
import "@angular/compiler";
import { TestBed } from "@angular/core/testing";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { listen } from "@tauri-apps/api/event";
import { beforeAll, describe, expect, it, vi } from "vitest";

const onDragDropEvent = vi.hoisted(() => vi.fn(async () => () => undefined));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(async () => () => undefined) }));
vi.mock("@tauri-apps/api/webview", () => ({ getCurrentWebview: () => ({ onDragDropEvent }) }));

import { BookmarksService } from "../bookmarks/bookmarks.service";
import { CommandRegistry } from "../commands/command-registry";
import { EditorService } from "../editor/editor.service";
import {
  MENU_EVENT,
  SHARE_SAVED_EVENT,
  VAULT_CHANGED_EVENT,
  VAULT_RESCANNED_EVENT,
  type VaultChange,
} from "../file/backend";
import { AutoSyncService } from "../git/auto-sync.service";
import { IndexService } from "../index/index.service";
import { ScriptsService } from "../scripts/scripts.service";
import { SettingsService } from "../settings/settings.service";
import { SkillsService } from "../skills/skills.service";
import { TabsService } from "../tabs/tabs.service";
import { RecentPickerService } from "../workspace/recent-picker.service";
import { ReleaseNotesService } from "../updater/release-notes.service";
import { WorkspaceService } from "../workspace/workspace.service";
import { WorkspacesService } from "../workspace/workspaces.service";
import { AppActionsService } from "./app-actions.service";
import { AppEventsService } from "./app-events.service";
import { CloseCoordinatorService } from "./close-coordinator.service";
import { FocusService } from "./focus.service";

describe("AppEventsService", () => {
  beforeAll(() => {
    TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting());
  });

  const showToast = vi.fn();
  const closeListen = vi.fn(async () => undefined);
  const announce = vi.fn();

  function setup(vaultRoot: string | null = null, headless = false) {
    const init = { init: async () => undefined };
    const changed = () => ({ onVaultChanged: vi.fn(async () => undefined) });
    const rescanned = () => ({ onVaultRescanned: vi.fn(async () => undefined) });
    const stub = (provide: unknown, useValue: object = {}) => ({ provide, useValue });
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        stub(AppActionsService, {
          runPendingExport: async () => (headless ? { headless } : null),
          openPending: async () => true,
          showToast,
        }),
        stub(AutoSyncService, { listenWindow: () => Promise.reject(new Error("no window")) }),
        stub(CloseCoordinatorService, { listen: closeListen }),
        stub(IndexService, init),
        stub(BookmarksService, init),
        stub(WorkspacesService, { refreshSaved: async () => undefined }),
        stub(CommandRegistry),
        stub(FocusService),
        stub(TabsService, {
          ...changed(),
          panes: () => [{ tabs: [{ doc: { path: () => "/v/a.md" } }] }],
          onExternalChange: vi.fn(async () => undefined),
        }),
        stub(WorkspaceService, {
          ...changed(),
          queueTreeReload: vi.fn(async () => undefined),
          vaultRoot: () => vaultRoot,
        }),
        stub(ScriptsService, { ...changed(), refresh: vi.fn(async () => undefined) }),
        stub(SkillsService, { ...changed(), ...rescanned() }),
        stub(EditorService),
        stub(SettingsService),
        stub(RecentPickerService),
        stub(ReleaseNotesService, { announce }),
      ],
    });
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    return TestBed.inject(AppEventsService).initDesktopIntegration();
  }

  it("tells about an update at a start with a window, not in a headless export (#1990)", async () => {
    announce.mockClear();
    await setup(null, true);
    expect(announce).not.toHaveBeenCalled();

    await setup();
    expect(announce).toHaveBeenCalledOnce();
  });

  it("registers the listeners after a failing listenWindow", async () => {
    await setup();

    expect(listen).toHaveBeenCalledWith(MENU_EVENT, expect.any(Function));
    expect(onDragDropEvent).toHaveBeenCalled();
  });

  it("hands the close of the window to the close coordinator (#1596)", async () => {
    closeListen.mockClear();
    await setup();

    expect(closeListen).toHaveBeenCalledOnce();
  });

  it.each([
    [1, "1 shared item saved to the inbox"],
    [3, "3 shared items saved to the inbox"],
  ])("says how many shared items were saved (%i)", async (count, message) => {
    await setup();
    const call = vi.mocked(listen).mock.calls.findLast(([name]) => name === SHARE_SAVED_EVENT)!;

    call[1]({ event: SHARE_SAVED_EVENT, id: 1, payload: count });

    expect(showToast).toHaveBeenLastCalledWith(message);
  });

  /** Delivers one batch of the vault watcher to the registered listener. */
  function vaultChanged(payload: VaultChange[]): void {
    const call = vi.mocked(listen).mock.calls.findLast(([name]) => name === VAULT_CHANGED_EVENT)!;
    call[1]({ event: VAULT_CHANGED_EVENT, id: 1, payload });
  }

  it("hands the changes of the vault watcher to the tabs with the vault root (#1594)", async () => {
    await setup("/v");
    const changes: VaultChange[] = [{ path: "a.md", kind: "modify" }];

    vaultChanged(changes);

    expect(TestBed.inject(TabsService).onVaultChanged).toHaveBeenCalledWith("/v", changes);
    expect(TestBed.inject(WorkspaceService).onVaultChanged).toHaveBeenCalledWith(changes);
  });

  it("gives the tabs nothing while no vault is open", async () => {
    await setup(null);

    vaultChanged([{ path: "a.md", kind: "modify" }]);

    expect(TestBed.inject(TabsService).onVaultChanged).not.toHaveBeenCalled();
  });

  it("reads the tree and the tabs again after a rescan of the vault", async () => {
    await setup("/v");
    const call = vi.mocked(listen).mock.calls.findLast(([name]) => name === VAULT_RESCANNED_EVENT)!;

    call[1]({ event: VAULT_RESCANNED_EVENT, id: 1, payload: [] });

    expect(TestBed.inject(TabsService).onExternalChange).toHaveBeenCalledWith("/v/a.md");
    expect(TestBed.inject(WorkspaceService).queueTreeReload).toHaveBeenCalled();
    expect(TestBed.inject(ScriptsService).refresh).toHaveBeenCalled();
    expect(TestBed.inject(SkillsService).onVaultRescanned).toHaveBeenCalled();
  });
});
