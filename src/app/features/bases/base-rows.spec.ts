import { describe, expect, it } from "vitest";

import type { BaseResult } from "../../core/file/backend";
import { editKey, viewRows } from "./base-rows";

const result: BaseResult = {
  view: "All",
  columns: [
    { id: "file.name", label: "Name" },
    { id: "count", label: "Count", property: "count" },
  ],
  rows: [
    {
      path: "sub/Dune.md",
      note: true,
      cover: null,
      cells: [
        { type: "text", value: "Dune" },
        { type: "number", value: 3 },
      ],
    },
  ],
  grouping: { label: "Kind", groups: [{ value: { type: "text", value: "book" }, rows: 1 }] },
  cards: null,
  unsupported: [],
};

describe("viewRows", () => {
  it("puts the heading of a group before its rows and names the file of a row", () => {
    const [group, row] = viewRows(result, new Map(), false);
    expect(group!.group).toEqual({ label: "Kind", value: "book", count: 1, summaries: null });
    expect(row!.title).toBe("Dune");
    expect(row!.cells[0]!.note).toBe("sub/Dune.md");
    expect(row!.properties.map((p) => p.label)).toEqual(["Count"]);
    expect(row!.cells[1]!.edit?.value).toBe(3);
  });

  it("shows an edited value, and gives a read-only table no editor", () => {
    const edited = new Map([[editKey("sub/Dune.md", "count"), { value: 4, pending: 1 }]]);
    const cell = viewRows(result, edited, true)[1]!.cells[1]!;
    expect(cell.text).toBe("4");
    expect(cell.edit).toBeNull();
  });

  it("hands the source of HTML and the file of its row on, and heads a group with the source", () => {
    const html = { type: "html" as const, value: "<b>x</b>" };
    const [group, row] = viewRows(
      {
        ...result,
        columns: [{ id: "formula.x", label: "x" }],
        rows: [{ ...result.rows[0]!, cells: [html] }],
        grouping: { label: "x", groups: [{ value: html, rows: 1 }] },
      },
      new Map(),
      false,
    );
    expect(group!.group!.value).toBe("<b>x</b>");
    expect(row!.cells[0]).toMatchObject({
      text: "<b>x</b>",
      html: { source: "<b>x</b>", path: "sub/Dune.md" },
    });
  });
});
