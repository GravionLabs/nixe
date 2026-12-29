// @vitest-environment jsdom
import "@angular/compiler";
import { signal } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { backend } from "../file/backend";
import type { IndexStatus, TagTreeRow } from "../file/backend";
import { IndexService } from "../index/index.service";
import { SearchService } from "../index/search.service";
import { ShellService } from "../shell/shell.service";
import { WorkspaceService } from "../workspace/workspace.service";
import { TagsService } from "./tags.service";
import { fakeBackend } from "../../../testing/fake-backend";

const rows = (...tags: string[]): TagTreeRow[] => tags.map((tag) => ({ tag, count: 1, total: 1 }));

const status = (state: IndexStatus["state"]): IndexStatus => ({
  state,
  done: 0,
  total: 0,
  notes: 0,
  error: null,
});

const vaultRoot = signal<string | null>("/v");
const indexStatus = signal(status("ready"));
const revision = signal(0);
const query = signal("");
const setQuery = vi.fn(async (text: string) => query.set(text));
const remember = vi.fn();
const show = vi.fn();

beforeAll(() => {
  TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting());
});

beforeEach(() => {
  localStorage.clear();
  vaultRoot.set("/v");
  indexStatus.set(status("ready"));
  revision.set(0);
  query.set("");
  setQuery.mockClear();
  remember.mockClear();
  show.mockClear();
  fakeBackend({ tagTree: async () => rows("a", "a/b"), indexStart: async () => undefined });
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({
    providers: [
      { provide: WorkspaceService, useValue: { vaultRoot } },
      { provide: IndexService, useValue: { status: indexStatus, revision } },
      { provide: SearchService, useValue: { query, setQuery, remember } },
      { provide: ShellService, useValue: { show } },
    ],
  });
});

const tags = (service: TagsService) => service.rows().map((row) => row.tag);

/** An answer of the backend that comes when the test says so. */
function later() {
  let resolve!: (rows: TagTreeRow[]) => void;
  let reject!: (error: unknown) => void;
  const answer = new Promise<TagTreeRow[]>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  vi.mocked(backend.tagTree).mockReturnValueOnce(answer);
  return { resolve, reject };
}

describe("TagsService", () => {
  it("reads the tags, folded, and reads again with a new index revision", async () => {
    const service = TestBed.inject(TagsService);
    expect(service.state()).toBe("loading");
    await service.refresh();
    expect(service.state()).toBe("ready");
    expect(tags(service)).toEqual(["a"]);

    service.toggle("a");
    const key = service.key();
    revision.set(1);
    expect(service.key()).not.toBe(key);
    const next = later();
    const reload = service.refresh();
    // The rows stay while the new ones are read.
    expect(service.state()).toBe("ready");
    expect(tags(service)).toEqual(["a", "a/b"]);
    next.resolve(rows("a", "a/b", "a/c"));
    await reload;
    expect(tags(service)).toEqual(["a", "a/b", "a/c"]);
  });

  it("folds again what it unfolded, and all with another vault", async () => {
    const service = TestBed.inject(TagsService);
    await service.refresh();
    service.toggle("a");
    service.toggle("a");
    expect(tags(service)).toEqual(["a"]);
    service.toggle("a");
    vaultRoot.set("/w");
    expect(service.state()).toBe("loading");
    await service.refresh();
    expect(tags(service)).toEqual(["a"]);
  });

  it("drops an answer that a newer request has passed", async () => {
    const service = TestBed.inject(TagsService);
    const old = later();
    const first = service.refresh();
    await service.refresh();
    old.resolve(rows("stale"));
    await first;
    expect(tags(service)).toEqual(["a"]);
  });

  it("drops an answer and a failure of another vault", async () => {
    const service = TestBed.inject(TagsService);
    const old = later();
    const first = service.refresh();
    vaultRoot.set("/w");
    old.resolve(rows("stale"));
    await first;
    expect(tags(service)).toEqual([]);
    expect(service.state()).toBe("loading");

    const failing = later();
    const second = service.refresh();
    vaultRoot.set("/x");
    failing.reject(new Error("gone"));
    await second;
    expect(service.state()).toBe("loading");
  });

  it("says when the read failed and reads again on retry", async () => {
    const service = TestBed.inject(TagsService);
    vi.mocked(backend.tagTree).mockRejectedValueOnce(new Error("locked"));
    await service.refresh();
    expect(service.state()).toBe("error");
    expect(service.busy()).toBe(false);
    await service.retry();
    expect(service.state()).toBe("ready");
    expect(backend.indexStart).not.toHaveBeenCalled();
  });

  it("asks nothing while the index is built and starts a failed one again", async () => {
    const service = TestBed.inject(TagsService);
    indexStatus.set(status("scanning"));
    await service.refresh();
    expect(service.state()).toBe("loading");
    indexStatus.set(status("error"));
    expect(service.state()).toBe("error");
    await service.retry();
    expect(backend.indexStart).toHaveBeenCalledWith("/v");
    expect(backend.tagTree).not.toHaveBeenCalled();
  });

  it("opens the search with the tag and remembers it", () => {
    query.set("bread");
    TestBed.inject(TagsService).openSearch("work/next");
    expect(show).toHaveBeenCalledWith("search");
    expect(setQuery).toHaveBeenCalledWith("tag:#work/next");
    expect(remember).toHaveBeenCalledWith("tag:#work/next");
  });

  it.each([
    [null, "name"],
    ["count", "count"],
    ["size", "name"],
  ])("starts with the stored order %j as %s", (stored, sort) => {
    if (stored) localStorage.setItem("nixe.tags.sort", stored);
    expect(TestBed.inject(TagsService).sort()).toBe(sort);
  });

  it("orders the rows and stores the order", async () => {
    fakeBackend({
      tagTree: async () => [
        { tag: "a", count: 1, total: 1 },
        { tag: "b", count: 2, total: 2 },
      ],
    });
    const service = TestBed.inject(TagsService);
    await service.refresh();
    expect(tags(service)).toEqual(["a", "b"]);
    service.setSort("count");
    expect(tags(service)).toEqual(["b", "a"]);
    expect(localStorage.getItem("nixe.tags.sort")).toBe("count");
  });

  it("unfolds the parents of matches without changing the folding", async () => {
    fakeBackend({ tagTree: async () => rows("a", "a/b", "c", "c/d") });
    const service = TestBed.inject(TagsService);
    await service.refresh();
    service.toggle("c");
    service.text.set("b");
    expect(tags(service)).toEqual(["a", "a/b"]);
    service.toggle("a");
    expect(tags(service)).toEqual(["a", "a/b"]);
    service.text.set("");
    expect(tags(service)).toEqual(["a", "c", "c/d"]);
  });

  it("drops the filter text with another vault", () => {
    const service = TestBed.inject(TagsService);
    service.text.set("a");
    vaultRoot.set("/w");
    expect(service.text()).toBe("");
  });

  it.each([
    ["", "a", "tag:#a"],
    ["bread ", "a", "bread tag:#a"],
    ["bread tag:#A", "a", "bread tag:#A"],
    ["tag:a/", "a", "tag:a/"],
    ["-tag:#a", "a", "-tag:#a tag:#a"],
    ["tag:#a/b", "a", "tag:#a/b tag:#a"],
    ['tag:"two words"', "two words", 'tag:"two words"'],
    ['"open phrase', "a", '"open phrase" tag:#a'],
    ["(a OR b", "a", "(a OR b) tag:#a"],
    ["-(a", "a", "-(a) tag:#a"],
    ['(a "b c', "a", '(a "b c") tag:#a'],
    ["(f(x", "a", "(f(x)) tag:#a"],
    ["bread OR", "a", "(bread OR) tag:#a"],
    ["tag:#a OR b", "a", "tag:#a OR b tag:#a"],
  ])("adds to the query %j the tag %j", (before, tag, after) => {
    query.set(before);
    TestBed.inject(TagsService).openSearch(tag, true);
    expect(setQuery).toHaveBeenCalledWith(after);
    expect(show).toHaveBeenCalledWith("search");
  });

  it("follows a rename: the branch stays unfolded and is to take the focus", async () => {
    const service = TestBed.inject(TagsService);
    await service.refresh();
    service.toggle("a");
    service.follow("a", "X");
    fakeBackend({ tagTree: async () => rows("X", "X/b") });
    await service.refresh();
    expect(tags(service)).toEqual(["X", "X/b"]);
    expect(service.renamed()).toEqual({ from: "a", to: "x" });
    vaultRoot.set("/w");
    expect(service.renamed()).toBeNull();
  });

  it.each([
    ["old", "job", ""],
    ["#JO", "job", "#JO"],
  ])("with the filter %j a rename to %s leaves the filter %j", (text, to, left) => {
    const service = TestBed.inject(TagsService);
    service.text.set(text);
    service.follow("old", to);
    expect(service.text()).toBe(left);
  });
});
