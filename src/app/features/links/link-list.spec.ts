import { describe, expect, it } from "vitest";

import type { BaseCell, BaseResult } from "../../core/file/backend";
import {
  collectionOf,
  collectionRows,
  dashboardOf,
  filterLinks,
  linkItems,
  openRows,
  rangeOf,
  sortLinks,
  tagRows,
  statusOf,
  webAddress,
  type LinkFilter,
  type LinkItem,
} from "./link-list";

const ALL: LinkFilter = { collection: null, tag: null, status: null, search: "" };

const link = (path: string, change: Partial<LinkItem> = {}): LinkItem => ({
  path,
  title: path,
  site: "",
  description: "",
  tags: [],
  saved: "",
  status: "unread",
  pinned: false,
  url: null,
  collection: "",
  cover: null,
  favicon: null,
  archive: [],
  ...change,
});

const LINKS = [
  link("a", { collection: "Recipes", tags: ["Food"], status: "read" }),
  link("b", { collection: "Recipes/Cakes", tags: ["food", "sweet"] }),
  link("c", { collection: "Recipes old", tags: ["later"] }),
  link("d"),
];

const paths = (filter: Partial<LinkFilter>) =>
  filterLinks(LINKS, { ...ALL, ...filter }).map((l) => l.path);

describe("filterLinks", () => {
  it("keeps every link without a filter", () => {
    expect(paths({})).toEqual(["a", "b", "c", "d"]);
    expect(filterLinks([], ALL)).toEqual([]);
  });

  it("keeps a collection with its sub folders, not a folder with a like name", () => {
    expect(paths({ collection: "Recipes" })).toEqual(["a", "b"]);
    expect(paths({ collection: "Recipes/Cakes" })).toEqual(["b"]);
    expect(paths({ collection: "Nope" })).toEqual([]);
  });

  it("filters by tag without regard to case, and by status", () => {
    expect(paths({ tag: "FOOD" })).toEqual(["a", "b"]);
    expect(paths({ status: "unread" })).toEqual(["b", "c", "d"]);
    expect(paths({ status: "read" })).toEqual(["a"]);
  });

  it("applies all filters together", () => {
    expect(paths({ collection: "Recipes", tag: "food", status: "unread" })).toEqual(["b"]);
  });

  it("searches the title, address, description and tags, every word somewhere", () => {
    const links = [
      link("a", { title: "Sourdough Bread", tags: ["Baking"] }),
      link("b", { title: "Other", url: "https://bread.example.com/x" }),
      link("c", { title: "Third", description: "About rye BREAD." }),
      link("d", { title: "None", site: "bread" }),
    ];
    const found = (search: string) => filterLinks(links, { ...ALL, search }).map((l) => l.path);
    expect(found("bread")).toEqual(["a", "b", "c"]);
    expect(found("  BREAD baking ")).toEqual(["a"]);
    expect(found("rye other")).toEqual([]);
    expect(found("   ")).toEqual(["a", "b", "c", "d"]);
  });
});

describe("sortLinks", () => {
  const links = [
    link("a", { title: "Beta", site: "z.example", saved: "2026-11-20T09:00:00+01:00" }),
    link("b", { title: "alpha", site: "y.example", saved: "2026-11-20T08:30:00Z" }),
    link("c", { title: "Gamma", site: "x.example" }),
  ];
  const order = (by: "saved" | "title" | "site", ascending: boolean) =>
    sortLinks(links, { by, ascending }).map((l) => l.path);

  it("sorts by the time of saved, across offsets, with unsaved links as the oldest", () => {
    expect(order("saved", false)).toEqual(["b", "a", "c"]);
    expect(order("saved", true)).toEqual(["c", "a", "b"]);
  });

  it("sorts by title and by site, up and down, without changing the list", () => {
    expect(order("title", true)).toEqual(["b", "a", "c"]);
    expect(order("title", false)).toEqual(["c", "a", "b"]);
    expect(order("site", true)).toEqual(["c", "b", "a"]);
    expect(order("site", false)).toEqual(["a", "b", "c"]);
    expect(links.map((l) => l.path)).toEqual(["a", "b", "c"]);
  });
});

describe("the navigation", () => {
  it("builds the tree of the folders with the number of links, sub folders counted", () => {
    const rows = collectionRows(["Empty", "Recipes", "Recipes/Cakes"], LINKS);
    expect(rows.map((r) => [r.path, r.name, r.depth, r.count, r.hasChildren])).toEqual([
      ["Empty", "Empty", 0, 0, false],
      ["Recipes", "Recipes", 0, 2, true],
      ["Recipes/Cakes", "Cakes", 1, 1, false],
      ["Recipes old", "Recipes old", 0, 1, false],
    ]);
  });

  it("adds the folders of links that the folder list does not hold", () => {
    const rows = collectionRows([], [link("x", { collection: "A/B" })]);
    expect(rows.map((r) => [r.path, r.count])).toEqual([
      ["A", 1],
      ["A/B", 1],
    ]);
  });

  it("hides the rows below a collapsed collection", () => {
    const rows = collectionRows(["A", "A/B", "A/B/C", "AB"], []);
    const open = (...collapsed: string[]) => openRows(rows, new Set(collapsed)).map((r) => r.path);
    expect(open()).toEqual(["A", "A/B", "A/B/C", "AB"]);
    expect(open("A/B")).toEqual(["A", "A/B", "AB"]);
    expect(open("A")).toEqual(["A", "AB"]);
  });

  it("counts each tag once per link, without regard to case", () => {
    expect(tagRows([...LINKS, link("e", { tags: ["Later", "later"] })])).toEqual([
      { tag: "Food", count: 2 },
      { tag: "later", count: 2 },
      { tag: "sweet", count: 1 },
    ]);
  });
});

describe("the values of a link", () => {
  it("reads only `read` as read", () => {
    expect(statusOf("read")).toBe("read");
    expect(statusOf(" Read ")).toBe("read");
    for (const other of ["unread", "", "done"]) expect(statusOf(other)).toBe("unread");
  });

  it("accepts web addresses only", () => {
    expect(webAddress(" https://example.com/a ")).toBe("https://example.com/a");
    expect(webAddress("HTTP://example.com")).toBe("HTTP://example.com");
    for (const other of ["", "file:///etc/passwd", "javascript:alert(1)", "https://", "a b"])
      expect(webAddress(other)).toBeNull();
  });

  it("names the collection by the folder below the links folder", () => {
    expect(collectionOf("Links/A.md", "Links")).toBe("");
    expect(collectionOf("Links/Recipes/A.md", "Links")).toBe("Recipes");
    expect(collectionOf("Web/Saved/Recipes/A.md", "Web/Saved")).toBe("Recipes");
    expect(collectionOf("Projects/A.md", "Links")).toBe("");
    expect(collectionOf("Linkshelf/A.md", "Links")).toBe("");
    expect(collectionOf("A.md", "Links")).toBe("");
  });
});

describe("linkItems", () => {
  const ids = ["file.name", "title", "site", "tags", "saved", "status", "url", "description"];
  ids.push("favicon", "archive", "pinned");
  const result = (path: string, cells: BaseCell[]): BaseResult => ({
    view: "Links",
    columns: ids.map((id) => ({ id, label: id })),
    rows: [{ path, cells, cover: null }],
    grouping: null,
    unsupported: [],
  });
  const text = (value: string): BaseCell => ({ type: "text", value });
  const none: BaseCell = { type: null, value: null };

  it("reads the properties of a row", () => {
    const cells: BaseCell[] = [
      text("A"),
      text("An article"),
      text("example.com"),
      { type: "list", value: ["#reading", "web"] },
      text("2026-11-20T09:30:00+01:00"),
      text("read"),
      text("https://example.com/a"),
      text("About it"),
      text("https://example.com/i.png"),
      { type: "list", value: [".archive/A.html"] },
      { type: "checkbox", value: true },
    ];
    expect(linkItems(result("Links/Web/A.md", cells), "Links")).toEqual([
      {
        path: "Links/Web/A.md",
        title: "An article",
        site: "example.com",
        description: "About it",
        tags: ["reading", "web"],
        saved: "2026-11-20T09:30:00+01:00",
        status: "read",
        pinned: true,
        url: "https://example.com/a",
        collection: "Web",
        cover: null,
        favicon: "https://example.com/i.png",
        archive: [".archive/A.html"],
      },
    ]);
  });

  it("falls back for missing properties", () => {
    const cells = [text("Bare"), none, none, none, none, none, none, none, none, none];
    expect(linkItems(result("Links/Bare.md", cells), "Links")[0]).toMatchObject({
      title: "Bare",
      site: "",
      tags: [],
      saved: "",
      status: "unread",
      pinned: false,
      url: null,
      favicon: null,
      archive: [],
    });
  });
});

describe("pinned", () => {
  it("is only the boolean true", () => {
    const columns = [{ id: "pinned", label: "Pinned" }];
    const pinned = (cell: BaseCell) =>
      linkItems(
        {
          view: "Links",
          columns,
          rows: [{ path: "Links/A.md", cells: [cell], cover: null }],
          grouping: null,
          unsupported: [],
        },
        "Links",
      )[0]!.pinned;
    expect(pinned({ type: "checkbox", value: true })).toBe(true);
    expect(pinned({ type: "checkbox", value: false })).toBe(false);
    expect(pinned({ type: "text", value: "true" })).toBe(false);
    expect(pinned({ type: null, value: null })).toBe(false);
  });
});

describe("collection colors", () => {
  const colors = { Recipes: "teal", "Recipes/Cakes": "mauve" };

  it("gives rows and Dashboard sections the stored color, else none", () => {
    const rows = collectionRows(["Empty", "Recipes", "Recipes/Cakes"], [], colors);
    expect(rows.map((r) => r.color)).toEqual([null, "teal", null]);
    expect(dashboardOf([], rows).sections.map((s) => s.color)).toEqual([null, "teal"]);
  });
});

describe("dashboardOf", () => {
  const saved = (path: string, collection: string, day: string): LinkItem =>
    link(path, { collection, saved: day });

  it("lists the newest links and a section per top-level collection", () => {
    const links = [
      saved("old", "Recipes", "2026-11-01"),
      saved("new", "Recipes/Cakes", "2026-11-03"),
      saved("loose", "", "2026-11-02"),
    ];
    const result = dashboardOf(links, collectionRows(["Empty"], links));
    expect(result.recent.map((l) => l.path)).toEqual(["new", "loose", "old"]);
    expect(result.sections.map((s) => [s.name, s.links.map((l) => l.path)])).toEqual([
      ["Empty", []],
      ["Recipes", ["new", "old"]],
    ]);
  });

  it("is empty without links and collections", () => {
    expect(dashboardOf([], [])).toEqual({ recent: [], sections: [] });
  });
});

describe("rangeOf", () => {
  it("holds the links between two, both included, in the order shown", () => {
    expect(rangeOf(LINKS, "b", "d")).toEqual(["b", "c", "d"]);
    expect(rangeOf(LINKS, "c", "a")).toEqual(["a", "b", "c"]);
    expect(rangeOf(LINKS, "b", "b")).toEqual(["b"]);
  });

  it("holds just the target when the start is not shown, and nothing for a target that is not", () => {
    expect(rangeOf(LINKS, "x", "c")).toEqual(["c"]);
    expect(rangeOf(LINKS, "a", "x")).toEqual([]);
  });
});
