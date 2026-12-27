import { describe, expect, it } from "vitest";
import { parse } from "yaml";

import { baseFilters, baseFormulas, baseSort } from "./base-edit-read";
import { editBase, propertyColumn } from "./base-edit";
import { scalarText } from "./base-edit-text";
import { readFilters } from "./base-filter";
import type { FilterCondition } from "./base-filter";

const add = (text: string, column: string, view = 0) =>
  editBase(text, { kind: "addColumn", view, column });

describe("editBase: adding a column", () => {
  it("appends to a flow list and changes only that line", () => {
    const before = [
      "# My books",
      'filters: file.inFolder("Books")',
      "views:",
      "  - type: table",
      "    name: All # the first",
      "    order: [file.name, 'rating']",
      "    custom: { keep: me }",
      "",
    ].join("\n");
    const after = before.replace("[file.name, 'rating']", "[file.name, 'rating', status]");
    expect(add(before, "status")).toEqual({ text: after });
  });

  it("appends to an empty flow list", () => {
    expect(add("views:\n  - type: table\n    order: []\n", "status")).toEqual({
      text: "views:\n  - type: table\n    order: [status]\n",
    });
  });

  it("appends to a flow list over several lines", () => {
    const before = "views:\n  - type: table\n    order: [\n      file.name,\n      rating\n    ]\n";
    expect(add(before, "status")).toEqual({
      text: before.replace("rating\n", "rating, status\n"),
    });
  });

  it("appends a line to a block list, after a trailing comment", () => {
    const before = [
      "views:",
      "  - type: table",
      "    order:",
      "      - file.name",
      '      - "rating" # stars',
      "    sort:",
      "      - property: rating",
      "        direction: DESC",
      "",
    ].join("\n");
    const after = before.replace(
      '      - "rating" # stars\n',
      '      - "rating" # stars\n      - status\n',
    );
    expect(add(before, "status")).toEqual({ text: after });
  });

  it("appends to a block list at the column of its dashes", () => {
    const before = "views:\n- type: table\n  order:\n  - file.name\n";
    expect(add(before, "status")).toEqual({ text: `${before}  - status\n` });
  });

  it("appends to a block list at the end of a file without a line end", () => {
    const before = "views:\n  - type: table\n    order:\n      - file.name";
    expect(add(before, "status")).toEqual({ text: `${before}\n      - status` });
  });

  it("gives a view without order the file name and the column", () => {
    const before = [
      "views:",
      "  - type: table",
      "    name: All",
      "  # between the views",
      "  - type: cards",
      "",
    ].join("\n");
    const after = before.replace(
      "    name: All\n",
      "    name: All\n    order: [file.name, status]\n",
    );
    expect(add(before, "status")).toEqual({ text: after });
  });

  it("adds order below a nested key of the view", () => {
    const before = [
      "views:",
      "  - type: table",
      "    sort:",
      "      - property: a",
      "        direction: ASC",
      "",
    ].join("\n");
    expect(add(before, "status")).toEqual({
      text: `${before}    order: [file.name, status]\n`,
    });
  });

  it("edits the view of the given index only", () => {
    const before = "views:\n  - type: table\n    order: [a]\n  - type: table\n    order: [b]\n";
    expect(add(before, "c", 1)).toEqual({
      text: "views:\n  - type: table\n    order: [a]\n  - type: table\n    order: [b, c]\n",
    });
  });

  it("fills an order without a value", () => {
    expect(add("views:\n  - type: table\n    order:\n", "status")).toEqual({
      text: "views:\n  - type: table\n    order: [file.name, status]\n",
    });
    expect(add("views:\n  - type: table\n    order:   # none yet\n", "status")).toEqual({
      text: "views:\n  - type: table\n    order:   [file.name, status] # none yet\n",
    });
  });

  it("gives a base without views a table view", () => {
    expect(add("filters: a == 1 # all\n", "status")).toEqual({
      text: "filters: a == 1 # all\nviews:\n  - type: table\n    order: [file.name, status]\n",
    });
    expect(add("filters: a == 1", "status")).toEqual({
      text: "filters: a == 1\nviews:\n  - type: table\n    order: [file.name, status]\n",
    });
    expect(add("", "status")).toEqual({
      text: "views:\n  - type: table\n    order: [file.name, status]\n",
    });
    expect(add("# only a comment\n", "status")).toEqual({
      text: "# only a comment\nviews:\n  - type: table\n    order: [file.name, status]\n",
    });
  });

  it("fills views without a value", () => {
    expect(add("views: # later\nfilters: a\n", "status")).toEqual({
      text: "views: # later\n  - type: table\n    order: [file.name, status]\nfilters: a\n",
    });
  });

  it("keeps CRLF line ends", () => {
    const block = "views:\r\n  - type: table\r\n    order:\r\n      - file.name\r\n";
    expect(add(block, "status")).toEqual({ text: `${block}      - status\r\n` });
    const noOrder = "views:\r\n  - type: table\r\n";
    expect(add(noOrder, "status")).toEqual({
      text: `${noOrder}    order: [file.name, status]\r\n`,
    });
    expect(add("filters: a\r\n", "status")).toEqual({
      text: "filters: a\r\nviews:\r\n  - type: table\r\n    order: [file.name, status]\r\n",
    });
    expect(add("views: # later\r\nfilters: a\r\n", "status")).toEqual({
      text: "views: # later\r\n  - type: table\r\n    order: [file.name, status]\r\nfilters: a\r\n",
    });
  });

  it("keeps a byte order mark", () => {
    const before = "﻿views:\n  - type: table\n    order: [a]\n";
    expect(add(before, "b")).toEqual({ text: before.replace("[a]", "[a, b]") });
  });

  it("quotes a name that would not read back as itself", () => {
    const before = "views:\n  - type: table\n    order: [a]\n";
    expect(add(before, "my # note")).toEqual({ text: before.replace("[a]", '[a, "my # note"]') });
    expect(add(before, "true")).toEqual({ text: before.replace("[a]", '[a, "true"]') });
    expect(add(before, "a, b")).toEqual({ text: before.replace("[a]", '[a, "a, b"]') });
    expect(add(before, "Lesezeit in Minuten")).toEqual({
      text: before.replace("[a]", "[a, Lesezeit in Minuten]"),
    });
  });

  it("refuses invalid YAML", () => {
    expect(add("views: [unclosed\n", "a")).toEqual({ refused: "invalid" });
    expect(add("views:\n  - type: table\nviews: []\n", "a")).toEqual({ refused: "invalid" });
  });

  it("refuses a flow list with comments inside", () => {
    const before = "views:\n  - type: table\n    order: [\n      a, # first\n      b\n    ]\n";
    expect(add(before, "c")).toEqual({ refused: "unsupported" });
  });

  it("refuses views that is no list, and forms it does not change", () => {
    for (const text of [
      "views: table\n",
      "views: null\n",
      "views: [{ type: table, order: [a] }]\n",
      "views:\n  - { type: table, order: [a] }\n",
      "views:\n  - type: table\n    order: a\n",
      "views:\n  - type: table\n    order: [[a]]\n",
      "views:\n  - type: table\n", // no second view
      "- a list\n",
      "{ views: [] }\n",
      "shared: &o [a]\nviews:\n  - type: table\n    order: *o\n",
      "views:\n  - type: table\n    order: &o [a]\nother: *o\n",
    ]) {
      const view = text === "views:\n  - type: table\n" ? 1 : 0;
      expect(add(text, "c", view), text).toEqual({ refused: "unsupported" });
    }
  });
});

describe("baseFormulas", () => {
  it("lists the formulas in the order of the file", () => {
    expect(baseFormulas("formulas:\n  total: a + b\n  ratio: a / b\n")).toEqual(["total", "ratio"]);
    expect(baseFormulas("views: [unclosed")).toEqual([]);
    expect(baseFormulas("filters: a\n")).toEqual([]);
  });
});

describe("propertyColumn", () => {
  it("prefixes a name that reads as a field or a formula", () => {
    expect(propertyColumn("status")).toBe("status");
    expect(propertyColumn("file.name")).toBe("note.file.name");
    expect(propertyColumn("formula.x")).toBe("note.formula.x");
    expect(propertyColumn("note.x")).toBe("note.note.x");
    expect(propertyColumn("filed")).toBe("filed");
  });
});

describe("scalarText", () => {
  it("writes plain text when it reads back, else double quotes", () => {
    expect(scalarText("file.name")).toBe("file.name");
    expect(scalarText("12")).toBe('"12"');
    expect(scalarText("- a")).toBe('"- a"');
    expect(scalarText(" a")).toBe('" a"');
    expect(scalarText("a: b")).toBe('"a: b"');
  });
});

const sortOf = (text: string, ...sort: [string, "ASC" | "DESC"][]) =>
  editBase(text, {
    kind: "setSort",
    view: 0,
    sort: sort.map(([property, direction]) => ({ property, direction })),
  });

describe("editBase: the sort of a view", () => {
  it("adds the key below the other keys and touches nothing else", () => {
    const before = "# base\nviews:\n  - type: table\n    name: All # x\n    order: [file.name]\n";
    expect(sortOf(before, ["rating", "DESC"])).toEqual({
      text: `${before}    sort:\n      - property: rating\n        direction: DESC\n`,
    });
  });

  it("replaces the sort of the view, with a second entry", () => {
    const before =
      "views:\n  - type: table\n    sort:\n      - property: a\n        direction: ASC\n    limit: 3\n";
    expect(sortOf(before, ["a", "ASC"], ["b", "DESC"])).toEqual({
      text:
        "views:\n  - type: table\n    sort:\n      - property: a\n        direction: ASC\n" +
        "      - property: b\n        direction: DESC\n    limit: 3\n",
    });
  });

  it("replaces a sort written in a flow list", () => {
    const before = "views:\n  - type: table\n    sort: [{ column: a }]\n    limit: 3\n";
    const result = sortOf(before, ["b", "ASC"]);
    expect(result).toEqual({
      text: "views:\n  - type: table\n    sort:\n      - property: b\n        direction: ASC\n    limit: 3\n",
    });
  });

  it("removes the key and leaves the other keys", () => {
    const before =
      "views:\n  - type: table\n    sort:\n      - property: a\n        direction: ASC\n    limit: 3\n";
    expect(sortOf(before)).toEqual({ text: "views:\n  - type: table\n    limit: 3\n" });
  });

  it("removes the key at the end of a file without a final line end", () => {
    const before = "views:\n  - type: table\n    sort: [a]";
    expect(sortOf(before)).toEqual({ text: "views:\n  - type: table\n" });
  });

  it("changes nothing when there is no sort to remove", () => {
    expect(sortOf("views:\n  - type: table\n")).toEqual({ text: "views:\n  - type: table\n" });
    expect(sortOf("")).toEqual({ text: "" });
  });

  it("gives a base without views one with the sort", () => {
    expect(sortOf("filters: x\n", ["a", "ASC"])).toEqual({
      text: "filters: x\nviews:\n  - type: table\n    sort:\n      - property: a\n        direction: ASC\n",
    });
  });

  it("changes only the chosen view", () => {
    const before =
      "views:\n  - type: table\n    sort:\n      - property: a\n        direction: ASC\n  - type: table\n";
    const result = editBase(before, {
      kind: "setSort",
      view: 1,
      sort: [{ property: "b", direction: "ASC" }],
    });
    expect(result).toEqual({
      text: `${before}    sort:\n      - property: b\n        direction: ASC\n`,
    });
  });

  it("refuses invalid YAML and a view in a flow map", () => {
    expect(sortOf("views: [", ["a", "ASC"])).toEqual({ refused: "invalid" });
    expect(sortOf("views:\n  - { type: table }\n", ["a", "ASC"])).toEqual({
      refused: "unsupported",
    });
  });

  it("refuses a sort that is the first key behind a dash", () => {
    expect(sortOf("views:\n  - sort: [a]\n    type: table\n")).toEqual({
      refused: "unsupported",
    });
  });
});

describe("baseSort", () => {
  it("reads the entries of a view, also the older column name", () => {
    const text =
      "views:\n  - type: table\n    sort:\n      - column: a\n      - property: b\n        direction: DESC\n";
    expect(baseSort(text, 0)).toEqual([
      { property: "a", direction: "ASC" },
      { property: "b", direction: "DESC" },
    ]);
  });

  it("is empty without a sort, a view or valid YAML", () => {
    expect(baseSort("views:\n  - type: table\n", 0)).toEqual([]);
    expect(baseSort("views:\n  - type: table\n", 3)).toEqual([]);
    expect(baseSort("views: [", 0)).toEqual([]);
  });
});

describe("editBase: setting the filters of a view", () => {
  const folder = (value: string, negated = false): FilterCondition => ({
    kind: "folder",
    negated,
    value,
  });
  const tag = (value: string, negated = false): FilterCondition => ({
    kind: "tag",
    negated,
    value,
  });
  const filtersOf = (text: string, conditions: FilterCondition[], view = 0) =>
    editBase(text, { kind: "setFilters", view, conditions });

  it("writes one condition as an expression after the keys of the view", () => {
    const before = "# base\nviews:\n  - type: table\n    name: All # x\n    order: [file.name]\n";
    expect(filtersOf(before, [folder("Books")])).toEqual({
      text: `${before}    filters: 'file.inFolder("Books")'\n`,
    });
  });

  it("writes several conditions as an and and replaces the old filters in place", () => {
    const before =
      'views:\n  - type: table\n    filters: file.hasTag("a")\n    order: [file.name]\n';
    expect(filtersOf(before, [tag("a"), folder("Books", true)])).toEqual({
      text:
        "views:\n  - type: table\n    filters:\n      and:\n" +
        "        - 'file.hasTag(\"a\")'\n        - '!file.inFolder(\"Books\")'\n" +
        "    order: [file.name]\n",
    });
  });

  it("escapes a quote and a backslash in the expression and in the YAML", () => {
    const result = filtersOf("views:\n  - type: table\n", [folder('It\'s "x" \\ y')]);
    expect(result).toEqual({
      text: "views:\n  - type: table\n    filters: 'file.inFolder(\"It''s \\\"x\\\" \\\\ y\")'\n",
    });
    const text = (result as { text: string }).text;
    expect(baseFilters(text, 0).view).toBe('file.inFolder("It\'s \\"x\\" \\\\ y")');
    expect(readFilters(baseFilters(text, 0).view)).toEqual([folder('It\'s "x" \\ y')]);
  });

  it("writes a line break of a folder name escaped, in double quotes", () => {
    const result = filtersOf("views:\n  - type: table\n", [folder("a\nb")]);
    expect(result).toEqual({
      text: "views:\n  - type: table\n    filters: 'file.inFolder(\"a\\nb\")'\n",
    });
    expect(readFilters(baseFilters((result as { text: string }).text, 0).view)).toEqual([
      folder("a\nb"),
    ]);
  });

  it("removes the key with the last condition, and keeps the other keys", () => {
    const before =
      'views:\n  - type: table\n    filters:\n      and:\n        - file.hasTag("a")\n    limit: 3\n';
    expect(filtersOf(before, [])).toEqual({ text: "views:\n  - type: table\n    limit: 3\n" });
  });

  it("changes nothing without filters to remove", () => {
    expect(filtersOf("views:\n  - type: table\n", [])).toEqual({
      text: "views:\n  - type: table\n",
    });
  });

  it("leaves the filters of the base and of the other views", () => {
    const before =
      'filters: file.inFolder("A")\nviews:\n  - type: table\n    filters: rating > 3\n  - type: table\n';
    expect(filtersOf(before, [tag("b")], 1)).toEqual({
      text: `${before}    filters: 'file.hasTag("b")'\n`,
    });
  });

  it("gives a base without views one with the filters", () => {
    expect(filtersOf("", [tag("b")])).toEqual({
      text: "views:\n  - type: table\n    filters: 'file.hasTag(\"b\")'\n",
    });
  });

  it("replaces a comparison it reads and writes property conditions (#1030)", () => {
    const before = "views:\n  - type: table\n    filters: rating > 3\n";
    const rating: FilterCondition = {
      kind: "property",
      field: "rating",
      operator: "ge",
      value: { type: "number", text: "4" },
    };
    const status: FilterCondition = {
      kind: "property",
      field: "my status",
      operator: "is",
      value: { type: "text", text: "it's" },
    };
    const result = filtersOf(before, [rating, status]);
    expect(result).toEqual({
      text:
        "views:\n  - type: table\n    filters:\n      and:\n" +
        "        - 'rating >= 4'\n        - 'note[\"my status\"] == \"it''s\"'\n",
    });
    const views = (parse((result as { text: string }).text) as { views: { filters: unknown }[] })
      .views;
    expect(readFilters(views[0]!.filters)).toEqual([rating, status]);
  });

  it("keeps CRLF line ends", () => {
    const before = 'views:\r\n  - type: table\r\n    filters: file.hasTag("a")\r\n';
    expect(filtersOf(before, [tag("a"), tag("b")])).toEqual({
      text:
        "views:\r\n  - type: table\r\n    filters:\r\n      and:\r\n" +
        "        - 'file.hasTag(\"a\")'\r\n        - 'file.hasTag(\"b\")'\r\n",
    });
  });

  it.each([
    ["an or", '    filters:\n      or:\n        - file.hasTag("a")\n'],
    ["a comparison with a function", "    filters: rating.round() > 3\n"],
    ["a comparison of two properties", "    filters: rating > other\n"],
    ["a not", '    filters:\n      not:\n        - file.hasTag("a")\n'],
  ])("refuses to replace %s", (_, filters) => {
    const before = `views:\n  - type: table\n${filters}`;
    expect(filtersOf(before, [tag("b")])).toEqual({ refused: "unsupported" });
    expect(filtersOf(before, [])).toEqual({ refused: "unsupported" });
  });
});

describe("baseFilters", () => {
  it("reads the filters of the base and of the view", () => {
    const text =
      'filters: file.inFolder("A")\nviews:\n  - type: table\n    filters:\n      or: [a]\n';
    expect(baseFilters(text, 0)).toEqual({ base: 'file.inFolder("A")', view: { or: ["a"] } });
    expect(baseFilters(text, 1)).toEqual({ base: 'file.inFolder("A")', view: undefined });
    expect(baseFilters("views: [", 0)).toEqual({ base: undefined, view: undefined });
  });
});

describe("editBase: views (#1018)", () => {
  const base = [
    "# My books",
    "views:",
    "  - type: table",
    "    name: All # the first",
    "    order: [file.name, rating]",
    "  - type: cards",
    "    name: Cards",
    "",
  ].join("\n");

  it("adds a table view with the order of another one", () => {
    expect(editBase(base, { kind: "addView", from: 0, name: "View 3" })).toEqual({
      text: `${base}  - type: table\n    name: View 3\n    order: [file.name, rating]\n`,
    });
  });

  it("adds a view without order when the copied one has none", () => {
    expect(editBase(base, { kind: "addView", from: 1, name: "View 3" })).toEqual({
      text: `${base}  - type: table\n    name: View 3\n`,
    });
  });

  it("gives a base without views its implicit view and the new one", () => {
    const result = editBase("filters: a\n", { kind: "addView", from: 0, name: "View 2" });
    expect(result).toEqual({
      text: "filters: a\nviews:\n  - type: table\n  - type: table\n    name: View 2\n",
    });
    expect(baseViewNames(result)).toEqual([undefined, "View 2"]);
    expect(editBase("", { kind: "addView", from: 0, name: "View 2" })).toHaveProperty("text");
  });

  it("quotes a name that needs it", () => {
    expect(editBase(base, { kind: "addView", from: 0, name: "A: b" })).toHaveProperty(
      "text",
      expect.stringContaining('name: "A: b"'),
    );
  });

  it("renames in place, keeping the comment", () => {
    expect(editBase(base, { kind: "renameView", view: 0, name: "Everything" })).toEqual({
      text: base.replace("name: All #", "name: Everything #"),
    });
  });

  it("renames a view whose name is its first key", () => {
    const before = "views:\n  - name: A\n    type: table\n";
    expect(editBase(before, { kind: "renameView", view: 0, name: "B" })).toEqual({
      text: "views:\n  - name: B\n    type: table\n",
    });
  });

  it("names a view that has no name", () => {
    expect(
      editBase("views:\n  - type: table\n    order: [a]\n", {
        kind: "renameView",
        view: 0,
        name: "Main",
      }),
    ).toEqual({ text: "views:\n  - type: table\n    order: [a]\n    name: Main\n" });
  });

  it("switches between table and cards", () => {
    expect(editBase(base, { kind: "setViewType", view: 0, type: "cards" })).toEqual({
      text: base.replace("type: table", "type: cards"),
    });
    expect(editBase(base, { kind: "setViewType", view: 1, type: "table" })).toEqual({
      text: base.replace("type: cards", "type: table"),
    });
    expect(
      editBase("views:\n  - name: A\n", { kind: "setViewType", view: 0, type: "cards" }),
    ).toEqual({ text: "views:\n  - name: A\n    type: cards\n" });
  });

  it("duplicates a view after it with its own name", () => {
    expect(editBase(base, { kind: "duplicateView", view: 0, name: "All 2" })).toEqual({
      text: [
        "# My books",
        "views:",
        "  - type: table",
        "    name: All # the first",
        "    order: [file.name, rating]",
        "  - type: table",
        "    name: All 2 # the first",
        "    order: [file.name, rating]",
        "  - type: cards",
        "    name: Cards",
        "",
      ].join("\n"),
    });
  });

  it("deletes a view and keeps the rest of the file", () => {
    expect(editBase(base, { kind: "deleteView", view: 0 })).toEqual({
      text: "# My books\nviews:\n  - type: cards\n    name: Cards\n",
    });
    expect(editBase(base, { kind: "deleteView", view: 1 })).toEqual({
      text: base.replace("  - type: cards\n    name: Cards\n", ""),
    });
  });

  it("keeps the last view", () => {
    expect(editBase("views:\n  - type: table\n", { kind: "deleteView", view: 0 })).toEqual({
      refused: "unsupported",
    });
  });

  it("refuses what it cannot change safely", () => {
    const flow = "views: [{type: table, name: A}]\n";
    for (const edit of [
      { kind: "addView", from: 0, name: "B" },
      { kind: "renameView", view: 0, name: "B" },
      { kind: "duplicateView", view: 0, name: "B" },
      { kind: "setViewType", view: 0, type: "cards" },
      { kind: "deleteView", view: 0 },
    ] as const) {
      expect(editBase(flow, edit)).toEqual({ refused: "unsupported" });
      expect(editBase("views: [", edit)).toEqual({ refused: "invalid" });
    }
    for (const edit of [
      { kind: "renameView", view: 5, name: "B" },
      { kind: "duplicateView", view: 5, name: "B" },
      { kind: "setViewType", view: 5, type: "cards" },
      { kind: "deleteView", view: 5 },
    ] as const) {
      expect(editBase("views:\n  - type: table\n  - type: cards\n", edit)).toEqual({
        refused: "unsupported",
      });
    }
  });

  it("works with CRLF", () => {
    const crlf = "views:\r\n  - type: table\r\n    name: A\r\n  - type: cards\r\n";
    expect(editBase(crlf, { kind: "deleteView", view: 1 })).toEqual({
      text: "views:\r\n  - type: table\r\n    name: A\r\n",
    });
    expect(editBase(crlf, { kind: "addView", from: 0, name: "B" })).toEqual({
      text: `${crlf}  - type: table\r\n    name: B\r\n`,
    });
  });
});

function baseViewNames(result: ReturnType<typeof editBase>): (string | undefined)[] {
  if (!("text" in result)) return [];
  const views = (parse(result.text) as { views: { name?: string }[] }).views;
  return views.map((v) => v.name);
}

describe("editBase: hiding and moving columns (#1029)", () => {
  const flow = [
    "# books",
    "views:",
    "  - type: table",
    "    name: All # first",
    "    order: [file.name, 'rating', status]",
    "    limit: 5",
    "",
  ].join("\n");
  const block = [
    "views:",
    "  - type: table",
    "    order:",
    "      - file.name",
    '      - "rating"',
    "      - status",
    "    limit: 5",
    "",
  ].join("\n");
  const ids = ["file.name", "rating", "status"];
  const hide = (text: string, index: number, view = 0, of = ids) =>
    editBase(text, { kind: "hideColumn", view, column: of[index]! });
  const move = (text: string, from: number, to: number, view = 0, of = ids) =>
    editBase(text, { kind: "moveColumn", view, column: of[from]!, to: of[to]! });

  it("names the column by id, so an entry the table does not show keeps its place", () => {
    const text = "views:\n  - type: table\n    order: [title, file.foo, status]\n";
    expect(editBase(text, { kind: "hideColumn", view: 0, column: "status" })).toEqual({
      text: text.replace("[title, file.foo, status]", "[title, file.foo]"),
    });
    expect(editBase(text, { kind: "moveColumn", view: 0, column: "status", to: "title" })).toEqual({
      text: text.replace("[title, file.foo, status]", "[status, title, file.foo]"),
    });
    expect(editBase(text, { kind: "hideColumn", view: 0, column: "missing" })).toEqual(
      expect.objectContaining({ refused: expect.anything() }),
    );
  });

  it("hides a column of a flow list and changes only that line", () => {
    expect(hide(flow, 1)).toEqual({
      text: flow.replace("[file.name, 'rating', status]", "[file.name, status]"),
    });
  });

  it("moves a column of a flow list and keeps its quoting", () => {
    expect(move(flow, 1, 2)).toEqual({
      text: flow.replace("[file.name, 'rating', status]", "[file.name, status, 'rating']"),
    });
    expect(move(flow, 2, 0)).toEqual({
      text: flow.replace("[file.name, 'rating', status]", "[status, file.name, 'rating']"),
    });
  });

  it("hides and moves in a block list", () => {
    expect(hide(block, 1)).toEqual({ text: block.replace('      - "rating"\n', "") });
    expect(move(block, 0, 1)).toEqual({
      text: block.replace(
        '      - file.name\n      - "rating"\n',
        '      - "rating"\n      - file.name\n',
      ),
    });
  });

  it("holds exactly that change when parsed again", () => {
    const result = move(flow, 0, 2) as { text: string };
    expect(parse(result.text).views[0]).toEqual({
      type: "table",
      name: "All",
      order: ["rating", "status", "file.name"],
      limit: 5,
    });
  });

  it("keeps the line ends of a CRLF file", () => {
    const crlf = block.replaceAll("\n", "\r\n");
    expect(hide(crlf, 2)).toEqual({ text: crlf.replace("      - status\r\n", "") });
  });

  it("works on the view that is named", () => {
    const two = `${flow}  - type: table\n    order: [a, b]\n`;
    expect(move(two, 0, 1, 1, ["a", "b"])).toEqual({ text: two.replace("[a, b]", "[b, a]") });
  });

  it("does not hide the last column", () => {
    expect(hide("views:\n  - type: table\n    order: [file.name]\n", 0)).toEqual({
      refused: "unsupported",
    });
  });

  it("refuses an index out of range, a view without order and a comment inside the list", () => {
    expect(hide(flow, 3)).toEqual({ refused: "unsupported" });
    expect(move(flow, 0, 3)).toEqual({ refused: "unsupported" });
    expect(hide("views:\n  - type: table\n", 0)).toEqual({ refused: "unsupported" });
    expect(hide("views:\n  - type: table\n    order: [a, # no\n      b]\n", 0)).toEqual({
      refused: "unsupported",
    });
    expect(hide(block.replace("      - status", "      # no\n      - status"), 0)).toEqual({
      refused: "unsupported",
    });
    expect(hide("a: [", 0)).toEqual({ refused: "invalid" });
  });
});
