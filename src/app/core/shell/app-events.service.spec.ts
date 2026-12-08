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
import { MENU_EVENT } from "../file/backend";
import { AutoSyncService } from "../git/auto-sync.service";
import { IndexService } from "../index/index.service";
import { ScriptsService } from "../scripts/scripts.service";
import { SettingsService } from "../settings/settings.service";
import { SkillsService } from "../skills/skills.service";
import { TabsService } from "../tabs/tabs.service";
import { RecentPickerService } from "../workspace/recent-picker.service";
import { WorkspaceService } from "../workspace/workspace.service";
import { WorkspacesService } from "../workspace/workspaces.service";
import { AppActionsService } from "./app-actions.service";
import { AppEventsService } from "./app-events.service";
import { FocusService } from "./focus.service";

describe("AppEventsService", () => {
  beforeAll(() => {
    TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting());
  });

  it("registers the listeners after a failing listenWindow", async () => {
    const init = { init: async () => undefined };
    const stub = (provide: unknown, useValue: object = {}) => ({ provide, useValue });
    TestBed.configureTestingModule({
      providers: [
        stub(AppActionsService, {
          runPendingExport: async () => null,
          openPending: async () => true,
        }),
        stub(AutoSyncService, { listenWindow: () => Promise.reject(new Error("no window")) }),
        stub(IndexService, init),
        stub(BookmarksService, init),
        stub(WorkspacesService, { refreshSaved: async () => undefined }),
        stub(CommandRegistry),
        stub(FocusService),
        stub(TabsService),
        stub(WorkspaceService),
        stub(ScriptsService),
        stub(SkillsService),
        stub(EditorService),
        stub(SettingsService),
        stub(RecentPickerService),
      ],
    });
    vi.spyOn(console, "warn").mockImplementation(() => undefined);

    await TestBed.inject(AppEventsService).initDesktopIntegration();

    expect(listen).toHaveBeenCalledWith(MENU_EVENT, expect.any(Function));
    expect(onDragDropEvent).toHaveBeenCalled();
  });
});
