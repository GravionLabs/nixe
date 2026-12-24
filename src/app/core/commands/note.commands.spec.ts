// @vitest-environment jsdom
import "@angular/compiler";
import { TestBed } from "@angular/core/testing";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";

import { BookmarksService } from "../bookmarks/bookmarks.service";
import { ComposerService } from "../composer/composer.service";
import { EditorService } from "../editor/editor.service";
import { DocumentService } from "../file/document.service";
import { GraphService } from "../graph/graph.service";
import { SavedSearchesService } from "../index/saved-searches.service";
import { MindMapService } from "../mind-map/mind-map.service";
import { AppActionsService } from "../shell/app-actions.service";
import { ShellService } from "../shell/shell.service";
import { TabsService } from "../tabs/tabs.service";
import { WorkspaceService } from "../workspace/workspace.service";
import { noteCommands } from "./note.commands";
import { PaletteService } from "./palette.service";

beforeAll(() => {
  TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting());
});

// The commands only capture these services; `find` uses none of them.
const STUBBED = [
  PaletteService,
  WorkspaceService,
  BookmarksService,
  SavedSearchesService,
  ShellService,
  ComposerService,
  AppActionsService,
  GraphService,
  MindMapService,
];

beforeEach(() => {
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({
    providers: STUBBED.map((token) => ({ provide: token, useValue: {} })),
  });
});

describe("the find command", () => {
  it.each([
    { view: "note", editing: true, opened: "editor" },
    { view: "note", editing: false, opened: "viewer" },
    { view: "pdf", editing: false, opened: "pdf" },
    { view: "pdf", editing: true, opened: "pdf" },
  ])(
    "finds in the $opened on a $view tab, editing: $editing (#1870)",
    ({ view, editing, opened }) => {
      const found: string[] = [];
      const tab = {
        view: () => view,
        viewer: { openFind: () => found.push("viewer") },
        pdf: () => ({ viewer: () => ({ openFind: () => found.push("pdf") }) }),
      };
      TestBed.overrideProvider(TabsService, { useValue: { activeTab: () => tab } });
      TestBed.overrideProvider(DocumentService, { useValue: { path: () => "/v/a.md" } });
      TestBed.overrideProvider(EditorService, {
        useValue: { editing: () => editing, handle: { find: () => found.push("editor") } },
      });
      const command = TestBed.runInInjectionContext(noteCommands).find((c) => c.id === "find")!;
      expect(command.when?.()).toBe(true);
      void command.run();
      expect(found).toEqual([opened]);
    },
  );

  it("offers no find without a note or a PDF", () => {
    TestBed.overrideProvider(TabsService, {
      useValue: { activeTab: () => ({ view: () => "note" }) },
    });
    TestBed.overrideProvider(DocumentService, { useValue: { path: () => null } });
    const command = TestBed.runInInjectionContext(noteCommands).find((c) => c.id === "find")!;
    expect(command.when?.()).toBe(false);
  });
});
