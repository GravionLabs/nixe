// @vitest-environment jsdom
import "@angular/compiler";
import { signal } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn() }));

import type { VaultChange } from "../file/backend";
import { backend } from "../file/backend";
import { ShellService } from "../shell/shell.service";
import { WorkspaceService } from "../workspace/workspace.service";
import { IndexService } from "./index.service";
import {
  SavedSearchesService,
  parseSearches,
  serializeSearches,
  withSearch,
} from "./saved-searches.service";
import { SearchService } from "./search.service";

const CONFLICT = `{
  "searches": [
<<<<<<< HEAD
    { "name": "a", "query": "x" }
=======
    { "name": "b", "query": "y" }
>>>>>>> theirs
  ]
}`;

/** A promise settled by the test. */
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe("the file of the saved searches", () => {
  it("is empty when it is missing or has no searches", () => {
    expect(parseSearches(null)).toEqual({ searches: [] });
    expect(parseSearches('{"v":1}')).toEqual({ v: 1, searches: [] });
  });

  it.each([
    [CONFLICT, "Git conflict markers"],
    ["", "not valid JSON"],
    ['{"searches":', "not valid JSON"],
    ["[]", "not a list of names and queries"],
    ["null", "not a list of names and queries"],
    ['{"searches":{}}', "not a list of names and queries"],
    ['{"searches":[{"name":"a"}]}', "not a list of names and queries"],
    ['{"searches":[{"name":1,"query":"x"}]}', "not a list of names and queries"],
  ])("says why %j is not valid", (text, reason) => {
    expect(() => parseSearches(text)).toThrow(reason);
  });

  it("is sorted by name with two spaces", () => {
    let file = withSearch(parseSearches(null), "beta", "tag:#b");
    file = withSearch(file, " Alpha ", 'path:work/ "x y"');
    expect(serializeSearches(file)).toBe(`{
  "searches": [
    {
      "name": "Alpha",
      "query": "path:work/ \\"x y\\""
    },
    {
      "name": "beta",
      "query": "tag:#b"
    }
  ]
}
`);
  });

  it("keeps unknown keys of the file and of an entry", () => {
    const file = parseSearches('{"v":2,"searches":[{"name":"A","query":"x","color":"red"}]}');
    expect(JSON.parse(serializeSearches(withSearch(file, "a", "y")))).toEqual({
      v: 2,
      searches: [{ name: "A", query: "y", color: "red" }],
    });
  });

  it("has a name once, upper and lower case being equal", () => {
    const file = parseSearches(
      '{"searches":[{"name":"Über","query":"1"},{"name":"über","query":"2"}]}',
    );
    expect(withSearch(file, "ÜBER", "3").searches).toEqual([{ name: "Über", query: "3" }]);
  });
});

describe("SavedSearchesService", () => {
  const vaultRoot = signal<string | null>("/v");
  const query = signal("tag:#x");
  const setQuery = vi.fn();
  const remember = vi.fn();
  const show = vi.fn();
  let files: Record<string, string | null>;
  let changed: (changes: readonly VaultChange[]) => void;
  let service: SavedSearchesService;
  const read = vi.spyOn(backend, "readVaultSearches");
  const write = vi.spyOn(backend, "writeVaultSearches");

  const names = () => service.searches().map((s) => s.name);
  const file = (...searches: string[]) =>
    JSON.stringify({ searches: searches.map((name) => ({ name, query: `q-${name}` })) });

  beforeAll(() => TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting()));

  beforeEach(() => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    vaultRoot.set("/v");
    query.set("tag:#x");
    setQuery.mockReset();
    show.mockReset();
    files = {};
    read.mockReset().mockImplementation(async (root) => files[root] ?? null);
    write.mockReset().mockImplementation(async (root, c) => void (files[root] = c));
  });

  async function settle(): Promise<void> {
    TestBed.tick();
    await new Promise((done) => setTimeout(done));
  }

  async function start(): Promise<void> {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        { provide: WorkspaceService, useValue: { vaultRoot } },
        { provide: SearchService, useValue: { query, setQuery, remember } },
        { provide: ShellService, useValue: { show } },
        {
          provide: IndexService,
          useValue: {
            onChanges: (listener: typeof changed) => {
              changed = listener;
              return () => undefined;
            },
          },
        },
      ],
    });
    service = TestBed.inject(SavedSearchesService);
    await settle();
  }

  it("lists the searches of the vault by name", async () => {
    files["/v"] = file("b", "Ä", "a");
    await start();
    expect(names()).toEqual(["a", "Ä", "b"]);
    expect(service.notice()).toBeNull();
  });

  it("stores the whole query under the name", async () => {
    await start();
    await service.save(" Mine ", ' tag:#x path:a/ root:W "y z" ');
    expect(JSON.parse(files["/v"]!)).toEqual({
      searches: [{ name: "Mine", query: ' tag:#x path:a/ root:W "y z" ' }],
    });
    expect(names()).toEqual(["Mine"]);
  });

  it("saves nothing without a name, a query or a vault", async () => {
    await start();
    await service.save("  ", "x");
    await service.save("a", " ");
    vaultRoot.set(null);
    await service.save("a", "x");
    expect(write).not.toHaveBeenCalled();
  });

  it("reads the file again before it writes", async () => {
    files["/v"] = file("a");
    await start();
    files["/v"] = file("a", "synced");
    await service.save("new", "x");
    expect(names()).toEqual(["a", "new", "synced"]);
    expect(JSON.parse(files["/v"]).searches).toHaveLength(3);
  });

  it("saves one after the other", async () => {
    await start();
    await Promise.all([service.save("a", "1"), service.save("b", "2"), service.save("c", "3")]);
    expect(names()).toEqual(["a", "b", "c"]);
    expect(JSON.parse(files["/v"]!).searches).toHaveLength(3);
  });

  it("leaves the list as it was when the write fails, says why, and saves the next one", async () => {
    files["/v"] = file("a");
    await start();
    write.mockRejectedValueOnce({ code: "unknown", params: {}, detail: "disk full" });
    await service.save("b", "x");
    expect(names()).toEqual(["a"]);
    expect(service.notice()).toBe("Search not saved: disk full");
    await service.save("c", "x");
    expect(names()).toEqual(["a", "c"]);
  });

  it.each([CONFLICT, "broken"])("never overwrites a file that is not valid", async (text) => {
    files["/v"] = text;
    await start();
    expect(names()).toEqual([]);
    expect(service.notice()).toMatch(/not readable.*(conflict markers|not valid JSON)/);
    await service.save("a", "x");
    expect(write).not.toHaveBeenCalled();
    expect(service.notice()).toMatch(/^Search not saved: the file/);
    expect(files["/v"]).toBe(text);
  });

  it("never overwrites a file that cannot be read", async () => {
    read.mockRejectedValue({ code: "unknown", params: {}, detail: "no access" });
    await start();
    expect(service.notice()).toContain("no access");
    await service.save("a", "x");
    expect(write).not.toHaveBeenCalled();
  });

  it("follows a change of the file from outside, not of other files", async () => {
    await start();
    files["/v"] = file("synced");
    changed([{ path: "note.md", kind: "modify" }]);
    await settle();
    expect(names()).toEqual([]);
    changed([{ path: ".nixe/searches.json", kind: "modify" }]);
    await settle();
    expect(names()).toEqual(["synced"]);
    files["/v"] = null;
    changed([{ path: "x.json", kind: "rename", from: ".nixe/searches.json" }]);
    await settle();
    expect(names()).toEqual([]);
  });

  it("empties the list when the file is damaged from outside", async () => {
    files["/v"] = file("a");
    await start();
    files["/v"] = CONFLICT;
    changed([{ path: ".nixe/searches.json", kind: "modify" }]);
    await settle();
    expect(names()).toEqual([]);
    expect(service.notice()).toContain("conflict markers");
  });

  it("shows the searches of another vault, and none without a vault", async () => {
    files = { "/v": file("a"), "/w": file("b") };
    await start();
    vaultRoot.set("/w");
    await settle();
    expect(names()).toEqual(["b"]);
    vaultRoot.set(null);
    await settle();
    expect(names()).toEqual([]);
  });

  it("drops a read that ends after another vault was opened", async () => {
    const slow = deferred<string | null>();
    read.mockReturnValueOnce(slow.promise);
    files["/w"] = file("b");
    await start();
    vaultRoot.set("/w");
    await settle();
    slow.resolve(file("a"));
    await settle();
    expect(names()).toEqual(["b"]);
  });

  it("a write that ends after another vault was opened changes nothing there", async () => {
    files["/w"] = file("b");
    await start();
    const slow = deferred<void>();
    write.mockReturnValueOnce(slow.promise);
    const saved = service.save("a", "x");
    await settle();
    vaultRoot.set("/w");
    await settle();
    slow.resolve();
    await saved;
    expect(write).toHaveBeenCalledExactlyOnceWith("/v", expect.any(String));
    expect(names()).toEqual(["b"]);
    expect(files["/w"]).toBe(file("b"));
  });

  const stored = JSON.stringify({
    v: 2,
    searches: [
      { name: "a", query: "1", color: "red" },
      { name: "b", query: "2", pinned: true },
    ],
  });

  it("renames only its entry and keeps unknown keys", async () => {
    files["/v"] = stored;
    await start();
    expect(await service.rename("a", " c ")).toBe("renamed");
    expect(JSON.parse(files["/v"])).toEqual({
      v: 2,
      searches: [
        { name: "b", query: "2", pinned: true },
        { name: "c", query: "1", color: "red" },
      ],
    });
    expect(names()).toEqual(["b", "c"]);
  });

  it("refuses the name of another search, but not another case of its own", async () => {
    files["/v"] = stored;
    await start();
    expect(await service.rename("a", " B ")).toBe("taken");
    expect(write).not.toHaveBeenCalled();
    expect(service.notice()).toBeNull();
    expect(await service.rename("a", "A")).toBe("renamed");
    expect(names()).toEqual(["A", "b"]);
  });

  it("deletes only its entry, and puts it back with its keys", async () => {
    files["/v"] = stored;
    await start();
    const undo = await service.remove("a");
    expect(JSON.parse(files["/v"])).toEqual({
      v: 2,
      searches: [{ name: "b", query: "2", pinned: true }],
    });
    expect(names()).toEqual(["b"]);
    await undo!();
    expect(JSON.parse(files["/v"])).toEqual(JSON.parse(stored));
    expect(names()).toEqual(["a", "b"]);
  });

  it("deletes after a save that is still running", async () => {
    await start();
    const saved = service.save("a", "1");
    const removed = service.remove("a");
    await saved;
    expect(await removed).not.toBeNull();
    expect(names()).toEqual([]);
  });

  it("does not undo over a search saved under the name since", async () => {
    files["/v"] = stored;
    await start();
    const undo = await service.remove("a");
    await service.save("A", "new");
    write.mockClear();
    await undo!();
    expect(write).not.toHaveBeenCalled();
    expect(service.notice()).toBe("Search not restored: another search has the name now");
  });

  it("does not undo in another vault", async () => {
    files["/v"] = stored;
    await start();
    const undo = await service.remove("a");
    vaultRoot.set("/w");
    await settle();
    write.mockClear();
    await undo!();
    expect(write).not.toHaveBeenCalled();
  });

  it("writes nothing for a search that is gone", async () => {
    files["/v"] = stored;
    await start();
    files["/v"] = file("z");
    expect(await service.remove("a")).toBeNull();
    await service.rename("b", "c");
    expect(write).not.toHaveBeenCalled();
    expect(names()).toEqual(["z"]);
  });

  it("says why a rename or delete failed", async () => {
    files["/v"] = stored;
    await start();
    write.mockRejectedValue({ code: "unknown", params: {}, detail: "disk full" });
    expect(await service.rename("a", "c")).toBe("failed");
    expect(service.notice()).toBe("Search not renamed: disk full");
    expect(await service.remove("a")).toBeNull();
    expect(service.notice()).toBe("Search not deleted: disk full");
    expect(names()).toEqual(["a", "b"]);
  });

  it("runs a search in the Search view", async () => {
    await start();
    service.run({ name: "a", query: "tag:#y" });
    expect(show).toHaveBeenCalledWith("search");
    expect(setQuery).toHaveBeenCalledWith("tag:#y");
    expect(remember).toHaveBeenCalledWith("tag:#y");
  });

  it("asks for a name in the Search view, only with a query", async () => {
    await start();
    query.set("  ");
    expect(service.askName()).toBe(false);
    expect(service.naming()).toBe(false);
    expect(show).not.toHaveBeenCalled();
    query.set("x");
    expect(service.askName()).toBe(true);
    expect(service.naming()).toBe(true);
    expect(show).toHaveBeenCalledWith("search");
    vaultRoot.set("/w");
    await settle();
    expect(service.naming()).toBe(false);
  });
});
