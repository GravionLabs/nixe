// @vitest-environment jsdom
import "@angular/compiler";
import { signal } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn() }));

import { backend } from "../file/backend";
import type { RootArg } from "../file/backend";
import { WorkspaceService } from "../workspace/workspace.service";
import { WorkspacesService } from "../workspace/workspaces.service";
import { IndexService } from "./index.service";
import { SearchService, hitKey, segments, sortHits, withOperator } from "./search.service";

describe("segments", () => {
  it("splits a snippet at the match markers", () => {
    expect(segments("a \u0001b\u0002 c \u0001d\u0002")).toEqual([
      { text: "a ", match: false },
      { text: "b", match: true },
      { text: " c ", match: false },
      { text: "d", match: true },
    ]);
    expect(segments("\u0001x\u0002")).toEqual([{ text: "x", match: true }]);
    expect(segments("plain")).toEqual([{ text: "plain", match: false }]);
  });
});

describe("SearchService", () => {
  const status = signal<{ state: string }>({ state: "ready" });
  const searchRoots = signal<RootArg[] | null>(null);
  const indexRevision = signal(0);
  const vaultRoot = signal<string | null>("/vault");
  let search: SearchService;

  beforeEach(() => {
    status.set({ state: "ready" });
    searchRoots.set(null);
    indexRevision.set(0);
    vaultRoot.set("/vault");
    vi.restoreAllMocks();
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        { provide: IndexService, useValue: { status, revision: signal(0) } },
        { provide: WorkspacesService, useValue: { searchRoots, indexRevision } },
        { provide: WorkspaceService, useValue: { vaultRoot } },
      ],
    });
    search = TestBed.inject(SearchService);
  });

  const tooLong = { code: "search-too-long", params: {}, detail: "the search took longer" };
  const hit = { path: "a.md", title: "a", modified: 0, matches: 0, snippets: [] };

  it("names the reason of a regular expression that is none (#2141)", async () => {
    vi.spyOn(backend, "searchNotes").mockRejectedValueOnce({
      code: "invalid-search",
      params: { reason: "unclosed group" },
      detail: "invalid regular expression: unclosed group",
    });
    await search.setQuery("/a(/");
    expect(search.problem()).toBe("The regular expression is not valid: unclosed group");
  });

  it("names a search that took too long, and no other failure (#2138)", async () => {
    const searchNotes = vi.spyOn(backend, "searchNotes").mockRejectedValueOnce(tooLong);
    await search.setQuery("tea");
    expect(search.state()).toBe("error");
    expect(search.problem()).toContain("Add a word or a filter");
    expect(search.hits()).toEqual([]);

    searchNotes.mockRejectedValueOnce({ code: "unknown", params: {}, detail: "disk" });
    await search.refresh();
    expect(search.state()).toBe("error");
    expect(search.problem()).toBeNull();

    searchNotes.mockRejectedValueOnce(tooLong).mockResolvedValueOnce([hit]);
    await search.refresh();
    await search.refresh();
    expect(search.state()).toBe("ready");
    expect(search.problem()).toBeNull();
  });

  it("shows the missing index, not an earlier time limit (#2138)", async () => {
    vi.spyOn(backend, "searchNotes").mockRejectedValue(tooLong);
    await search.setQuery("tea");
    status.set({ state: "error" });
    expect(search.state()).toBe("error");
    expect(search.problem()).toBeNull();
  });

  it("lets no late answer of an older query change the newer one (#2138)", async () => {
    for (const late of [{ code: "cancelled", params: {}, detail: "cancelled" }, tooLong]) {
      let fail: (error: unknown) => void = () => {};
      vi.spyOn(backend, "searchNotes")
        .mockReturnValueOnce(new Promise((_, reject) => (fail = reject)))
        .mockResolvedValueOnce([hit]);
      const older = search.setQuery("te");
      await search.setQuery("tea");
      fail(late);
      await older;
      expect(search.hits()).toEqual([hit]);
      expect(search.state()).toBe("ready");
      expect(search.problem()).toBeNull();
      vi.restoreAllMocks();
    }
  });

  it("remembers the last 10 queries, newest first and each once (#1224)", () => {
    search.remember("  one ");
    search.remember("two");
    search.remember("   ");
    search.remember("one");
    expect(search.recent()).toEqual(["one", "two"]);
    for (let i = 0; i < 10; i++) search.remember(`q${i}`);
    expect(search.recent()).toHaveLength(10);
    expect(search.recent()[0]).toBe("q9");
    expect(search.recent()).not.toContain("one");
    search.clearRecent();
    expect(search.recent()).toEqual([]);
  });

  it("remembers the query of the field by default, not every text set (#1224)", async () => {
    vi.spyOn(backend, "searchNotes").mockResolvedValue([]);
    await search.setQuery("ty");
    await search.setQuery("typed");
    expect(search.recent()).toEqual([]);
    search.remember();
    expect(search.recent()).toEqual(["typed"]);
  });

  it("forgets the recent queries when another vault opens (#1224)", () => {
    TestBed.tick();
    search.remember("one");
    TestBed.tick();
    expect(search.recent()).toEqual(["one"]);
    vaultRoot.set("/other");
    TestBed.tick();
    expect(search.recent()).toEqual([]);
  });

  it("searches all roots of a workspace and again when they are indexed (#117)", async () => {
    const roots = [
      { path: "/a", name: "A" },
      { path: "/b", name: "B" },
    ];
    searchRoots.set(roots);
    const hits = [{ path: "a.md", title: "a", root: "B", rootPath: "/b", snippets: [] }];
    const spy = vi.spyOn(backend, "searchWorkspace").mockResolvedValue(hits as never);
    const single = vi.spyOn(backend, "searchNotes");
    await search.setQuery("x root:B");
    expect(spy).toHaveBeenCalledWith(roots, "x root:B");
    expect(single).not.toHaveBeenCalled();
    expect(search.hits()).toEqual(hits);
    const before = search.key();
    indexRevision.set(1);
    expect(search.key()).not.toBe(before);
  });

  it("tells hits of equal path in different roots apart", () => {
    const a = { path: "t.md", rootPath: "/a" } as never;
    const b = { path: "t.md", rootPath: "/b" } as never;
    expect(hitKey(a)).not.toBe(hitKey(b));
  });

  it("sets a query and searches the index", async () => {
    const hits = [{ path: "a.md", title: "a", snippets: [] }];
    const spy = vi.spyOn(backend, "searchNotes").mockResolvedValue(hits);
    search.openWith("tag:#work");
    await vi.waitFor(() => expect(search.hits()).toEqual(hits));
    expect(spy).toHaveBeenCalledWith("tag:#work");
    expect(search.state()).toBe("ready");
  });

  it("does not search an empty query or while the index is building", async () => {
    const spy = vi.spyOn(backend, "searchNotes").mockResolvedValue([]);
    await search.setQuery("   ");
    expect(search.state()).toBe("idle");
    status.set({ state: "scanning" });
    await search.setQuery("x");
    expect(search.state()).toBe("loading");
    expect(spy).not.toHaveBeenCalled();
  });

  it("lets the newest query win and reports failures", async () => {
    let first!: (h: never[]) => void;
    vi.spyOn(backend, "searchNotes")
      .mockImplementationOnce(() => new Promise((r) => (first = r)))
      .mockResolvedValueOnce([{ path: "new.md", title: "new", snippets: [] }]);
    const slow = search.setQuery("one");
    await search.setQuery("two");
    first([]);
    await slow;
    expect(search.hits().map((h) => h.path)).toEqual(["new.md"]);

    vi.spyOn(backend, "searchNotes").mockRejectedValue("boom");
    await search.setQuery("three");
    expect(search.state()).toBe("error");
  });
});

describe("sortHits and withOperator", () => {
  const hit = (path: string, title: string, modified: number) => ({
    path,
    title,
    modified,
    matches: 0,
    snippets: [],
  });
  const hits = [hit("x/b.md", "b", 10), hit("a.md", "C", 30), hit("c.md", "a", 20)];

  it("keeps the order of the backend for relevance and does not change the input", () => {
    expect(sortHits(hits, "relevance")).toBe(hits);
    sortHits(hits, "name");
    expect(hits.map((h) => h.title)).toEqual(["b", "C", "a"]);
  });

  it("sorts by name and by modified time, newest first", () => {
    expect(sortHits(hits, "name").map((h) => h.title)).toEqual(["a", "b", "C"]);
    expect(sortHits(hits, "modified").map((h) => h.modified)).toEqual([30, 20, 10]);
  });

  it("appends an operator with a space", () => {
    expect(withOperator("", "tag:#")).toBe("tag:#");
    expect(withOperator("quick ", "path:")).toBe("quick path:");
  });
});
