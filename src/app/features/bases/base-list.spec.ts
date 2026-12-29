// @vitest-environment jsdom
import "@angular/compiler";
import { readFileSync } from "node:fs";
import { beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ convertFileSrc: (path: string) => `asset://${path}` }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn() }));

import type { BaseCell, BaseList, BaseResult } from "../../core/file/backend";
import { baseDiagnostics } from "./base-completion";
import { listSections, spaced } from "./base-list";
import { viewRows } from "./base-rows";
import { fakeBackend, initBaseTests, render } from "./base.testing";

const none: BaseCell = { type: null, value: null };
const text = (value: string): BaseCell => ({ type: "text", value });

const result = (
  list: Partial<BaseList> = {},
  rows: Record<string, BaseCell[]> = {
    "Dune.md": [text("Dune"), text("Herbert"), { type: "number", value: 5 }],
    "Emma.md": [text("Emma"), none, { type: "checkbox", value: false }],
    "Walden.md": [text("Walden"), text(""), { type: "list", value: [] }],
  },
  grouped?: number[],
): BaseResult => ({
  view: "L",
  columns: [
    { id: "file.name", label: "Name" },
    { id: "author", label: "Author" },
    { id: "rating", label: "Rating" },
  ].map((c) => ({ ...c, property: null })),
  rows: Object.entries(rows).map(([path, cells]) => ({ path, note: true, cover: null, cells })),
  grouping: grouped
    ? { label: "Status", groups: grouped.map((n, i) => ({ value: text(`s${i}`), rows: n })) }
    : null,
  cards: null,
  list: { markers: "bullet", indentProperties: false, separator: ",", ...list },
  unsupported: [],
});

const sections = (answer: BaseResult) =>
  listSections(
    viewRows(answer, new Map(), true),
    answer.columns.map((c) => c.label),
  );

describe("listSections", () => {
  it("makes the first column the main text and leaves missing values out", () => {
    const [only, ...more] = sections(result());

    expect(more).toEqual([]);
    expect(only!.group).toBeNull();
    expect(only!.items.map((i) => i.main.text)).toEqual(["Dune", "Emma", "Walden"]);
    expect(only!.items.map((i) => i.rest.map((p) => p.label))).toEqual([
      ["Author", "Rating"],
      ["Rating"],
      [],
    ]);
  });

  it("shows the name of the file when the first column has no value", () => {
    const [only] = sections(result({}, { "books/Dune.md": [none, text("Herbert"), none] }));

    expect(only!.items[0]!.main).toMatchObject({ text: "Dune", note: "books/Dune.md" });
    expect(only!.items[0]!.rest.map((p) => p.cell.text)).toEqual(["Herbert"]);
  });

  it("gives each group its own section, also an empty one", () => {
    const all = sections(result({}, undefined, [2, 0, 1]));

    expect(all.map((s) => [s.group!.value, s.group!.count, s.items.length])).toEqual([
      ["s0", 2, 2],
      ["s1", 0, 0],
      ["s2", 1, 1],
    ]);
  });

  it("puts a blank after a separator that has none", () => {
    expect([",", " -", " | ", ""].map(spaced)).toEqual([", ", " - ", " | ", " "]);
  });
});

describe("BaseListComponent", () => {
  beforeAll(initBaseTests);

  async function shown(answer: BaseResult) {
    fakeBackend(
      async () => answer,
      () => [{ name: "L", type: "list" }],
    );
    const view = render();
    await view.settle();
    const items = () => [...view.el.querySelectorAll<HTMLElement>(".items > li")];
    const line = (el: Element) => el.textContent!.replace(/\s+/g, " ").trim();
    return { ...view, items, line };
  }

  it("shows the values on one line, divided by the separator", async () => {
    const view = await shown(result({ separator: " -" }));

    expect(view.el.querySelector("table")).toBeNull();
    expect(view.el.querySelector("ul.items:not(.plain)")).not.toBeNull();
    expect(view.items().map(view.line)).toEqual(["Dune - Herbert - 5", "Emma -", "Walden"]);
    expect(view.items()[1]!.querySelector("input")!.disabled).toBe(true);
  });

  it("shows the further values as indented items with their headers", async () => {
    const view = await shown(result({ indentProperties: true }));
    const [dune, , walden] = view.items();

    expect([...dune!.querySelectorAll(".properties li")].map(view.line)).toEqual([
      "Author: Herbert",
      "Rating: 5",
    ]);
    expect(dune!.querySelector(".separator")).toBeNull();
    expect(walden!.querySelector(".properties")).toBeNull();
  });

  it("numbers each group from the start under its heading", async () => {
    const view = await shown(result({ markers: "number" }, undefined, [2, 1]));

    expect([...view.el.querySelectorAll("h3")].map(view.line)).toEqual([
      "Status: s0 2",
      "Status: s1 1",
    ]);
    expect([...view.el.querySelectorAll("ol")].map((ol) => ol.children.length)).toEqual([2, 1]);
  });

  it("shows no markers for none", async () => {
    const view = await shown(result({ markers: "none" }));

    expect(view.el.querySelector("ul.items.plain")).not.toBeNull();
  });

  it("opens the file of an entry and offers no column", async () => {
    const view = await shown(result());

    view.items()[0]!.querySelector("button")!.click();
    await view.settle();

    expect(view.tabs.openPreview).toHaveBeenCalledWith("/vault/Dune.md");
    expect(view.el.querySelector("app-base-list input[type=text]")).toBeNull();
  });

  it("says that there are no files", async () => {
    const view = await shown(result({}, {}));

    expect(view.el.querySelector("app-base-list")!.textContent).toContain("No files");
  });
});

describe("list base", () => {
  it("has nothing to report in the editor", () => {
    expect(baseDiagnostics(readFileSync("fixtures/bases/list.base", "utf8"))).toEqual([]);
  });
});
