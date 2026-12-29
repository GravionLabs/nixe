// @vitest-environment jsdom
import "@angular/compiler";
import { beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ convertFileSrc: (path: string) => `asset://${path}` }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn() }));

import { readFileSync } from "node:fs";

import type { BaseCell, BaseResult } from "../../core/file/backend";
import { baseCompletions, baseDiagnostics } from "./base-completion";
import { kanbanColumns } from "./base-kanban";
import { viewRows } from "./base-rows";
import { fakeBackend, initBaseTests, menuItem, render } from "./base.testing";

const text = (value: string): BaseCell => ({ type: "text", value });
const none: BaseCell = { type: null, value: null };

const row = (path: string, ...cells: BaseCell[]) => ({ path, note: true, cover: null, cells });

const board = (grouped = true): BaseResult => ({
  view: "Board",
  columns: [
    { id: "title", label: "Title", property: "title" },
    { id: "owner", label: "Owner", property: "owner" },
  ],
  rows: [
    row("p/atlas.md", text("Atlas project"), text("Ada")),
    row("p/beacon.md", none, none),
    row("p/comet.md", text("Comet"), {
      type: "link",
      value: { text: "web", path: null, url: "https://example.com" },
    }),
  ],
  grouping: grouped
    ? {
        label: "Status",
        groups: [
          { value: text("Planned"), rows: 2 },
          { value: text("In progress"), rows: 0 },
          { value: none, rows: 1 },
        ],
      }
    : null,
  cards: null,
  kanban: { image: false, imageFit: "cover", imageAspectRatio: 1, columnWidth: 300 },
  unsupported: [],
});

const columns = (result: BaseResult) =>
  kanbanColumns(
    viewRows(result, new Map(), true),
    result.columns.map((c) => c.label),
  );

describe("kanbanColumns", () => {
  it("makes one column per group, also an empty one, and keeps the order of the rows", () => {
    const made = columns(board());

    expect(made.map((c) => [c.group?.value, c.group?.count, c.cards.map((r) => r.path)])).toEqual([
      ["Planned", 2, ["p/atlas.md", "p/beacon.md"]],
      ["In progress", 0, []],
      ["No value", 1, ["p/comet.md"]],
    ]);
  });

  it("titles a card with its first value, else with the name of the file, and lists the rest", () => {
    const cards = columns(board())[0]!.cards;

    expect(cards.map((c) => c.title)).toEqual(["Atlas project", "beacon"]);
    expect(cards[1]!.properties.map((p) => [p.label, p.cell.text])).toEqual([["Owner", ""]]);
  });

  it("puts all cards into one column without a heading when the view does not group", () => {
    const made = columns(board(false));

    expect(made).toHaveLength(1);
    expect(made[0]!.group).toBeNull();
    expect(made[0]!.cards).toHaveLength(3);
  });

  it("has no column without rows and groups", () => {
    expect(kanbanColumns([], [])).toEqual([]);
  });
});

describe("BaseComponent kanban", () => {
  beforeAll(initBaseTests);

  async function shown(result: BaseResult) {
    fakeBackend(
      async () => result,
      () => [{ name: "Board", type: "kanban" }],
    );
    const view = render();
    await view.settle();
    return view;
  }

  const clean = (el: Element) => el.textContent!.replace(/\s+/g, " ").trim();

  it("shows labeled columns with a list of cards, their headings and links", async () => {
    const view = await shown(board());

    const region = view.el.querySelector<HTMLElement>(".board-scroll")!;
    expect(region.getAttribute("aria-label")).toBe("Library.base");
    expect(region.style.getPropertyValue("--column-width")).toBe("300px");
    const made = [...region.querySelectorAll("section")];
    expect(made.map((s) => s.getAttribute("aria-label"))).toEqual([
      "Planned",
      "In progress",
      "No value",
    ]);
    expect(made.map((s) => clean(s.querySelector("h3")!))).toEqual([
      "Planned 2",
      "In progress 0",
      "No value 1",
    ]);
    expect(made.map((s) => s.querySelectorAll("ul > li").length)).toEqual([2, 0, 1]);
    expect(view.el.querySelector("table")).toBeNull();
    expect(view.el.querySelector(".hint")).toBeNull();

    region.querySelector<HTMLButtonElement>(".card-title")!.click();
    expect(view.tabs.openPreview).toHaveBeenCalledWith("/vault/p/atlas.md");
    made[2]!.querySelector<HTMLButtonElement>("dd button")!.click();
    await view.settle();
    expect(view.opener.urls).toEqual(["https://example.com"]);
  });

  it("says that a view without groupBy needs one and offers Edit base", async () => {
    const view = await shown(board(false));

    const message = view.el.querySelector('app-base-kanban [role="status"]')!;
    expect(clean(message)).toContain("needs a property to group by");
    expect(message.querySelector("button")!.getAttribute("aria-label")).toBe("Edit base");
    expect(view.el.querySelector(".board-scroll h3")).toBeNull();
    expect(view.el.querySelectorAll("article.card")).toHaveLength(3);
  });

  it("shows no table hint on a board that lists only the file name", async () => {
    const result = board();
    result.columns = [{ id: "file.name", label: "file.name", property: null }];
    const view = await shown(result);

    expect(view.el.querySelector(".board-scroll")).not.toBeNull();
    expect(view.el.querySelector(".hint")).toBeNull();
  });

  it("offers Show as kanban in the menu of another view", async () => {
    fakeBackend(
      async () => ({ ...board(), kanban: null }),
      () => [{ name: "All", type: "table" }],
    );
    const view = render();
    await view.settle();

    view.el.querySelector<HTMLButtonElement>(".view-menu")!.click();
    await view.settle();

    expect(menuItem("Show as kanban")).toBeDefined();
  });
});

describe("base completion of a kanban view", () => {
  it("offers the type and the width of a column", () => {
    const labels = (source: string) =>
      baseCompletions(source, source.length, [])?.options.map((o) => o.label) ?? [];

    expect(labels("views:\n  - type: k")).toContain("kanban");
    expect(labels("views:\n  - type: kanban\n    col")).toContain("columnWidth");
  });

  it("reports nothing in the fixture", () => {
    const source = readFileSync("fixtures/bases/kanban.base", "utf8");

    expect(baseDiagnostics(source)).toEqual([]);
  });
});
