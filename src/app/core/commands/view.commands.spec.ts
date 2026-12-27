// @vitest-environment jsdom
import "@angular/compiler";
import { signal } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";

import { EditorService } from "../editor/editor.service";
import { DocumentService } from "../file/document.service";
import { MindMapService } from "../mind-map/mind-map.service";
import { SettingsService } from "../settings/settings.service";
import { AppActionsService } from "../shell/app-actions.service";
import { PanelStateService } from "../shell/panel-state.service";
import { TabsService } from "../tabs/tabs.service";
import { WorkspaceService } from "../workspace/workspace.service";
import { viewCommands } from "./view.commands";

describe("the view commands", () => {
  const lineNumbers = signal(false);

  beforeAll(() => TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting()));

  beforeEach(() => {
    TestBed.resetTestingModule();
    lineNumbers.set(false);
    TestBed.configureTestingModule({
      providers: [
        ...[
          WorkspaceService,
          DocumentService,
          TabsService,
          EditorService,
          AppActionsService,
          PanelStateService,
          MindMapService,
        ].map((token) => ({ provide: token, useValue: {} })),
        { provide: SettingsService, useValue: { lineNumbers } },
      ],
    });
  });

  it("toggles the line numbers (#1988)", async () => {
    const command = TestBed.runInInjectionContext(viewCommands).find(
      (c) => c.id === "toggle-line-numbers",
    )!;
    await command.run();
    expect(lineNumbers()).toBe(true);
    await command.run();
    expect(lineNumbers()).toBe(false);
  });
});
