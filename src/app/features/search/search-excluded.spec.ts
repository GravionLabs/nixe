// @vitest-environment jsdom
import "@angular/compiler";
import { readFileSync } from "node:fs";
import { signal } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn() }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn() }));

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

/** The text of the Search view for `query`, which finds nothing. */
function view(query: string): string {
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({
    providers: [
      {
        provide: SearchService,
        useValue: {
          state: signal("ready"),
          hits: signal([]),
          query: signal(query),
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
  return (fixture.nativeElement as HTMLElement).textContent ?? "";
}

describe("SearchComponent: a query of excluded terms only (#1946)", () => {
  it("says that the query needs a term to look for", () => {
    const text = view("-draft -tag:#old");
    expect(text).toContain("Add a term to look for");
    expect(text).not.toContain("No results");
  });

  it("says that nothing matches when there is something to look for", () => {
    const text = view("tea -draft");
    expect(text).toContain("No results");
    expect(text).not.toContain("Add a term to look for");
  });
});
