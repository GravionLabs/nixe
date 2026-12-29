// @vitest-environment jsdom
import "@angular/compiler";
import { readFileSync } from "node:fs";
import { signal } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn() }));

import { BookmarksService } from "../../core/bookmarks/bookmarks.service";
import { DocumentService } from "../../core/file/document.service";
import { ReplaceService } from "../../core/index/replace.service";
import { SavedSearchesService } from "../../core/index/saved-searches.service";
import { SearchService } from "../../core/index/search.service";
import { TabsService } from "../../core/tabs/tabs.service";
import { WorkspaceService } from "../../core/workspace/workspace.service";
import { WorkspacesService } from "../../core/workspace/workspaces.service";
import { SearchComponent } from "./search.component";

beforeAll(() => {
  TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting());
});

/** The alert of the Search view after a failed search. */
function alert(problem: string | null): string {
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({
    providers: [
      {
        provide: SearchService,
        useValue: {
          state: signal("error"),
          problem: signal(problem),
          hits: signal([]),
          query: signal("tea"),
          key: signal("k"),
          refresh: vi.fn(),
          recent: signal([]),
        },
      },
      {
        provide: ReplaceService,
        useValue: {
          enabled: signal(false),
          replacement: signal(""),
          regex: signal(false),
          caseSensitive: signal(false),
          wholeWord: signal(false),
          refresh: vi.fn(),
        },
      },
      { provide: DocumentService, useValue: { path: signal(null) } },
      { provide: TabsService, useValue: {} },
      {
        provide: SavedSearchesService,
        useValue: { searches: signal([]), naming: signal(false) },
      },
      { provide: BookmarksService, useValue: {} },
      { provide: WorkspaceService, useValue: { vaultRoot: signal("/vault") } },
      { provide: WorkspacesService, useValue: { searchRoots: signal(null) } },
    ],
  });
  TestBed.overrideComponent(SearchComponent, {
    set: {
      templateUrl: undefined,
      styleUrl: undefined,
      template: readFileSync("src/app/features/search/search.component.html", "utf8"),
    },
  });
  const fixture = TestBed.createComponent(SearchComponent);
  fixture.detectChanges();
  const alerts = (fixture.nativeElement as HTMLElement).querySelectorAll('[role="alert"]');
  expect(alerts).toHaveLength(1);
  return alerts[0].textContent?.trim() ?? "";
}

describe("SearchComponent: a failed search (#2138)", () => {
  it("shows the problem of the search in the place of the results", () => {
    expect(alert("The search took too long.")).toBe("The search took too long.");
  });

  it("says that the index is not available for any other failure", () => {
    expect(alert(null)).toBe("The vault index is not available.");
  });
});
