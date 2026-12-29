import { describe, expect, it } from "vitest";

import type { BaseResult } from "../../core/file/backend";
import { viewRows, viewSummaries } from "./base-rows";

const sum = (value: number) => ({ name: "Sum", value: { type: "number", value } });

describe("the summaries of a base table", () => {
  it("are shown like cells, an empty and a failed one too", () => {
    const shown = viewSummaries([
      null,
      sum(12),
      { name: "Max", value: { type: null, value: null } },
      { name: "Min", value: { type: "error", value: "no such function" } },
    ]);
    expect(shown?.map((s) => s && [s.name, s.cell.text, s.cell.failed])).toEqual([
      null,
      ["Sum", "12", false],
      ["Max", "", false],
      ["Min", "no such function", true],
    ]);
    expect(viewSummaries(null)).toBeNull();
  });

  it("go with the heading of their group", () => {
    const result: BaseResult = {
      view: null,
      columns: [{ id: "price", label: "Price", property: null }],
      rows: [],
      grouping: {
        label: "State",
        groups: [{ value: { type: "text", value: "open" }, rows: 0, summaries: [sum(0)] }],
      },
      cards: null,
      unsupported: [],
    };
    const [heading] = viewRows(result, new Map(), true);
    expect(heading?.group?.summaries?.map((s) => s?.cell.text)).toEqual(["0"]);
  });
});
