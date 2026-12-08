// @vitest-environment jsdom
import "@angular/compiler";
import { signal } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { CommandRegistry } from "../commands/command-registry";
import { SavedSearchCommandsService } from "./saved-search-commands.service";
import { SavedSearchesService, type SavedSearch } from "./saved-searches.service";

describe("the commands of the saved searches", () => {
  const searches = signal<readonly SavedSearch[]>([]);
  const run = vi.fn();
  let registry: CommandRegistry;

  beforeAll(() => TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting()));

  beforeEach(() => {
    searches.set([]);
    run.mockReset();
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [{ provide: SavedSearchesService, useValue: { searches, run } }],
    });
    registry = TestBed.inject(CommandRegistry);
    registry.register({ id: "other", group: "Navigate", title: "Other", run: () => undefined });
    TestBed.inject(SavedSearchCommandsService);
    TestBed.tick();
  });

  const show = (list: readonly SavedSearch[]) => {
    searches.set(list);
    TestBed.tick();
  };
  const ids = () => registry.available().map((c) => c.id);

  it("has none without a saved search", () => {
    expect(ids()).toEqual(["other"]);
  });

  it("lists each search in Navigate with its query and runs it", () => {
    const search = { name: "Open work", query: "tag:#open path:work/" };
    show([search]);
    expect(registry.get("saved-search:Open work")).toMatchObject({
      title: "Search: Open work",
      detail: "tag:#open path:work/",
      group: "Navigate",
    });
    expect(registry.execute("saved-search:Open work")).toBe(true);
    expect(run).toHaveBeenCalledWith(search);
  });

  it("follows the list: a new query, a rename, a delete and another vault", () => {
    show([
      { name: "a", query: "x" },
      { name: "b", query: "y" },
    ]);
    expect(ids()).toEqual(["other", "saved-search:a", "saved-search:b"]);

    show([
      { name: "a", query: "z" },
      { name: "c", query: "y" },
    ]);
    expect(ids()).toEqual(["other", "saved-search:a", "saved-search:c"]);
    expect(registry.get("saved-search:a")?.detail).toBe("z");

    // Without a vault, and while the next one is read, the list is empty.
    show([]);
    expect(ids()).toEqual(["other"]);
  });
});
