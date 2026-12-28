// @vitest-environment jsdom
import "@angular/compiler";
import { TestBed } from "@angular/core/testing";
import { beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
  convertFileSrc: (path: string) => `asset://${path}`,
}));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn() }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn(), ask: vi.fn() }));
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: vi.fn() }));

import type { BaseResult, BaseSort, BaseView } from "../../core/file/backend";
import { BaseComponent } from "./base.component";
import { fakeBackend, initBaseTests, render, settle, table } from "./base.testing";

describe("BaseComponent views", () => {
  beforeAll(initBaseTests);
  const VIEWS: BaseView[] = [
    { name: "Board", type: "cards" },
    { name: "All", type: "table" },
    { name: null, type: "table" },
  ];
  /** The queries as `[view, sort]`. */
  let queries: [number | null, BaseSort | null][];

  async function shown(views: () => BaseView[] = () => VIEWS) {
    queries = [];
    fakeBackend(async (_source, view, sort) => {
      queries.push([view, sort]);
      if (view === 0) throw 'Views of type "cards" are not supported yet; only "table" is.';
      return table(`View ${view}`);
    }, views);
    const view = render();
    await view.settle();
    const switcher = () => [
      ...view.el.querySelectorAll<HTMLButtonElement>("hx-select-button button"),
    ];
    const choose = async (label: string) => {
      switcher()
        .find((b) => b.textContent!.trim() === label)!
        .click();
      await view.settle();
    };
    const headers = () => [...view.el.querySelectorAll<HTMLElement>("thead th")];
    const sort = async (column: number) => {
      headers()[column]!.querySelector("button")!.click();
      await view.settle();
    };
    return { ...view, switcher, choose, headers, sort };
  }

  it("lists the views by name and shows the first table view", async () => {
    const view = await shown();
    expect(view.switcher().map((b) => b.textContent!.trim())).toEqual(["Board", "All", "View 3"]);
    expect(queries).toEqual([[1, null]]);
    expect(view.cells()[0]![0]).toBe("View 1");
  });

  it("shows the chosen view and keeps the switcher when it cannot be shown", async () => {
    const view = await shown();
    await view.choose("View 3");
    expect(view.cells()[0]![0]).toBe("View 2");

    await view.choose("Board");
    expect(view.alert()).toContain("not supported yet");
    expect(view.el.querySelector("table")).toBeNull();

    await view.choose("All");
    expect(view.cells()[0]![0]).toBe("View 1");
    expect(view.baseChoice().view).toEqual({ index: 1, name: "All" });
  });

  it("follows the chosen view when the file moves it, and falls back when it is gone", async () => {
    let views = VIEWS;
    const view = await shown(() => views);
    // A click on the default view alone is no choice.
    await view.choose("View 3");
    await view.choose("All");

    views = [VIEWS[2]!, VIEWS[0]!, VIEWS[1]!];
    view.index.revision.set(1);
    await view.settle();
    expect(queries.at(-1)).toEqual([2, null]);

    view.baseChoice.update((c) => ({ ...c, sort: { property: "file.name", direction: "ASC" } }));
    await view.settle();
    views = [VIEWS[0]!, VIEWS[2]!];
    view.index.revision.set(2);
    await view.settle();
    expect(queries.at(-1)).toEqual([1, null]);
    expect(view.baseChoice()).toEqual({ view: null, sort: null });
  });

  it("drops the sort when an unnamed view is gone and another unnamed one shows", async () => {
    let views: BaseView[] = [
      { name: null, type: "table" },
      { name: null, type: "table" },
    ];
    const view = await shown(() => views);
    await view.choose("View 2");
    view.baseChoice.update((c) => ({ ...c, sort: { property: "file.name", direction: "ASC" } }));
    await view.settle();

    views = [views[0]!];
    view.index.revision.set(1);
    await view.settle();

    expect(queries.at(-1)).toEqual([0, null]);
    expect(view.baseChoice()).toEqual({ view: null, sort: null });
  });

  it("keeps the view and the sort of the tab, and drops the sort with another view", async () => {
    const view = await shown();
    view.baseChoice.update((c) => ({ ...c, sort: { property: "file.name", direction: "ASC" } }));
    await view.settle();
    const sort = { property: "file.name", direction: "ASC" };
    // The tab is shown again: a new component reads the choice of the tab.
    view.fixture.destroy();
    queries.length = 0;
    const again = TestBed.createComponent(BaseComponent);
    await settle(again);
    expect(queries.at(-1)).toEqual([1, sort]);
    again.destroy();

    const other = await shown();
    other.baseChoice.update((c) => ({ ...c, sort: { property: "file.name", direction: "ASC" } }));
    await other.settle();
    await other.choose("View 3");
    expect(queries.at(-1)).toEqual([2, null]);
  });

  it("heads each group with its value and number of rows", async () => {
    const grouped: BaseResult = {
      ...table("Dune"),
      grouping: {
        label: "State",
        groups: [
          { value: { type: "text", value: "read" }, rows: 1 },
          { value: { type: "text", value: "wish" }, rows: 0 },
          { value: { type: null, value: null }, rows: 1 },
        ],
      },
    };
    fakeBackend(async () => grouped);
    const view = render();
    await view.settle();

    expect(view.cells().map((row) => row[0]?.replace(/\s+/g, " "))).toEqual([
      undefined,
      "Dune",
      undefined,
      undefined,
      "Empty",
    ]);
    const headings = [...view.el.querySelectorAll("tbody th")].map((th) =>
      th.textContent!.replace(/\s+/g, " ").trim(),
    );
    expect(headings).toEqual(["State: read 1", "State: wish 0", "State: No value 1"]);
    expect(view.el.querySelector("tbody th")!.getAttribute("colspan")).toBe("4");
  });
});
