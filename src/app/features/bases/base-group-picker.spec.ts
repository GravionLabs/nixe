// @vitest-environment jsdom
import "@angular/compiler";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ convertFileSrc: (path: string) => `asset://${path}` }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn() }));

import { TestBed } from "@angular/core/testing";

import type { BaseResult } from "../../core/file/backend";
import { editBase } from "./base-edit";
import { fakeFile, initBaseTests, render, table } from "./base.testing";

const group = (text: string, property = "status", view = 0) =>
  editBase(text, { kind: "setGroupBy", view, property });

/** A board with `lines` below its name. */
const board = (...lines: string[]) =>
  ["views:", "  - type: kanban", "    name: Board", ...lines.map((l) => `    ${l}`), ""].join("\n");

/** Two boards; the second takes its `groupOrder` from the anchor in the first. */
const SHARED_ORDER = [
  "views:",
  "  - type: kanban",
  "    groupBy: { property: author, direction: ASC }",
  "    groupOrder: &o [b, a]",
  "  - type: kanban",
  "    groupBy: { property: author, direction: ASC }",
  "    groupOrder: *o",
  "",
].join("\n");

describe("editBase: group by", () => {
  it.each([
    [
      "adds groupBy to a view without it",
      board(),
      board("groupBy:", "  property: status", "  direction: ASC"),
    ],
    [
      "fills a groupBy without a value",
      board("groupBy:", "columnWidth: 200"),
      board("groupBy:", "  property: status", "  direction: ASC", "columnWidth: 200"),
    ],
    [
      "keeps the comment of a groupBy without a value",
      board("groupBy: # pick one", "columnWidth: 200"),
      board("groupBy: # pick one", "  property: status", "  direction: ASC", "columnWidth: 200"),
    ],
    [
      "replaces the property, keeps the direction and the comments, removes groupOrder",
      board(
        "# the groups",
        "groupBy:",
        "  property: author # who",
        "  direction: DESC",
        "groupOrder:",
        "  - Ada",
        "  - null",
        "columnWidth: 200",
      ),
      board(
        "# the groups",
        "groupBy:",
        "  property: status # who",
        "  direction: DESC",
        "columnWidth: 200",
      ),
    ],
    [
      "changes a flow map in place and removes a flow groupOrder",
      board("groupBy: { property: author, direction: DESC }", "groupOrder: [Ada, 'C#']"),
      board("groupBy: { property: status, direction: DESC }"),
    ],
    [
      "adds the direction to a flow map",
      board("groupBy: {property: author}"),
      board("groupBy: {property: status, direction: ASC}"),
    ],
    [
      "adds the direction to a block map",
      board("groupBy:", "  property: author"),
      board("groupBy:", "  property: status", "  direction: ASC"),
    ],
    [
      "adds the property to a map without one",
      board("groupBy: { direction: DESC }"),
      board("groupBy: { property: status, direction: DESC }"),
    ],
    [
      "fills an empty map",
      board("groupBy: {}"),
      board("groupBy: { property: status, direction: ASC }"),
    ],
    [
      "renames the old column key",
      board("groupBy:", "  column: author", "  direction: ASC"),
      board("groupBy:", "  property: status", "  direction: ASC"),
    ],
    [
      "removes a groupOrder left without groupBy",
      board("groupOrder: [Ada]", "columnWidth: 200"),
      board("columnWidth: 200", "groupBy:", "  property: status", "  direction: ASC"),
    ],
    [
      "keeps a comment below the removed groupOrder",
      board(
        "groupBy: { property: a, direction: ASC }",
        "groupOrder:",
        "  - x",
        "# width",
        "columnWidth: 200",
      ),
      board("groupBy: { property: status, direction: ASC }", "# width", "columnWidth: 200"),
    ],
    [
      "removes a groupOrder written at the indent of its key",
      board(
        "groupBy: { property: a, direction: ASC }",
        "groupOrder:",
        "- x",
        "- y",
        "columnWidth: 200",
      ),
      board("groupBy: { property: status, direction: ASC }", "columnWidth: 200"),
    ],
  ])("%s", (_, before, after) => {
    expect(group(before)).toEqual({ text: after });
    const crlf = (text: string) => text.replaceAll("\n", "\r\n");
    expect(group(crlf(before))).toEqual({ text: crlf(after) });
  });

  it.each([
    ["note.status", "status"],
    ["Status", "status"],
    ['note["Status"]', "status"],
    ["note['my status']", "my status"],
    ['formula["big"]', "formula.big"],
    ["file.name", "file.name"],
  ])("keeps groupOrder and the text when %s is chosen as %s", (written, chosen) => {
    const text = board(
      "groupBy:",
      `  property: ${written}`,
      "  direction: ASC",
      "groupOrder: [b, a]",
    );

    expect(group(text, chosen)).toEqual({ text });
  });

  it.each([
    ["file.name", "note.file.name"],
    ["note.file.name", "file.name"],
    ["formula.big", "big"],
    ["formula.Big", "formula.big"],
    ['note["formula.big"]', "formula.big"],
  ])("removes groupOrder when %s becomes the other property %s", (written, chosen) => {
    const lines = (property: string) => ["groupBy:", `  property: ${property}`, "  direction: ASC"];

    expect(group(board(...lines(written), "groupOrder: [b, a]"), chosen)).toEqual({
      text: board(...lines(chosen)),
    });
  });

  it("removes a groupOrder whose values only look like comments", () => {
    const before = board(
      "groupBy: { property: a, direction: ASC }",
      "groupOrder:",
      "  - O'Brien",
      '  - "a # b"',
      "  - C#",
      "  - |-",
      "    # text",
    );

    expect(group(before)).toEqual({
      text: board("groupBy: { property: status, direction: ASC }"),
    });
  });

  it("changes only the shown view and quotes a name that needs it", () => {
    const two = "views:\n  - type: table\n  - type: kanban\n";

    expect(group(two, "a: b", 1)).toEqual({
      text: `views:\n  - type: table\n  - type: kanban\n    groupBy:\n      property: "a: b"\n      direction: ASC\n`,
    });
  });

  it.each([
    ["a groupBy that is a string", board("groupBy: author")],
    ["a groupBy behind an anchor", board("groupBy: &g", "  property: author")],
    ["a property without a value", board("groupBy:", "  property:")],
    ["a direction without a value", board("groupBy:", "  property: a", "  direction:")],
    ["a comment inside groupOrder", board("groupBy: { property: a }", "groupOrder:", "  - x # y")],
    [
      "comments between apostrophes in groupOrder",
      board("groupBy: { property: a }", "groupOrder:", "  - O'Brien # first", "  - O'Neil"),
    ],
    [
      "a comment with an apostrophe in groupOrder",
      board("groupBy: { property: a }", "groupOrder:", "  - O'Brien # it's first"),
    ],
    ["a comment behind a null groupBy", board("groupBy: ~ # pick one")],
    ["a groupOrder with an anchor that is used later", SHARED_ORDER],
    ["a flow view", "views: [{ type: kanban }]\n"],
    ["a view that is not there", "filters: a\n"],
  ])("refuses %s", (_, text) => {
    expect(group(text)).toEqual({ refused: "unsupported" });
  });

  it("refuses invalid YAML", () => {
    expect(group("views: [")).toEqual({ refused: "invalid" });
  });
});

describe("BaseComponent group by", () => {
  beforeAll(initBaseTests);

  afterEach(() => {
    TestBed.resetTestingModule();
    document.body.querySelectorAll("hx-popover, .cdk-overlay-container").forEach((e) => e.remove());
  });

  const YAML = `formulas:\n  big: 1\n${board()}`;

  const result = (grouped: boolean): BaseResult => ({
    ...table("Dune"),
    kanban: { image: false, imageFit: "cover", imageAspectRatio: 1, columnWidth: 300 },
    grouping: grouped ? { label: "Author", groups: [] } : null,
  });

  async function shown(grouped = false, text = YAML) {
    const disk = fakeFile(text, {
      query: async () => result(grouped),
      views: () => [{ name: "Board", type: "kanban" }],
      answers: {
        properties: async () => [
          { name: "status", count: 9, type: "text" },
          { name: "rating", count: 2, type: "number" },
        ],
      },
    });
    const view = render();
    await view.settle();
    return { ...view, disk };
  }

  const button = (el: HTMLElement) => el.querySelector<HTMLButtonElement>(".group-by");
  const options = () => [
    ...document.querySelectorAll<HTMLElement>(".group-list .hx-listbox-option"),
  ];
  const option = (label: string) => options().find((o) => o.textContent!.trim() === label)!;

  it("is in the message of a board without groupBy and lists all that can group", async () => {
    const view = await shown();

    const message = view.el.querySelector('app-base-kanban [role="status"]')!;
    expect(message.querySelector(".group-by")!.textContent!.trim()).toBe("Group by");
    button(view.el)!.click();
    await view.settle();

    const labels = options().map((o) => o.textContent!.trim());
    expect(labels.slice(0, 3)).toEqual(["status", "rating", "file.name"]);
    expect(labels.at(-1)).toBe("formula.big");
  });

  it("names the current property on a grouped board", async () => {
    const view = await shown(true);

    expect(view.el.querySelectorAll(".group-by")).toHaveLength(1);
    expect(button(view.el)!.textContent!.trim()).toBe("Group by: Author");
  });

  it("writes the chosen property into the file", async () => {
    const view = await shown();

    button(view.el)!.click();
    await view.settle();
    option("status").click();
    await view.settle();

    expect(view.disk.text).toBe(
      `formulas:\n  big: 1\n${board("groupBy:", "  property: status", "  direction: ASC")}`,
    );
  });

  /** Opens the list, filters it to `rating` and presses ArrowDown in the filter field. */
  async function filteredList() {
    const view = await shown();
    button(view.el)!.click();
    await view.settle();
    const filter = document.querySelector<HTMLInputElement>(".group-list .hx-listbox-filter")!;
    filter.value = "rat";
    filter.dispatchEvent(new Event("input"));
    await view.settle();
    expect(options().map((o) => o.textContent!.trim())).toEqual(["rating"]);

    filter.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
    await view.settle();
    const list = document.querySelector<HTMLElement>(".group-list [role='listbox']")!;
    expect(document.activeElement).toBe(list);
    // The CDK listbox reads `keyCode`.
    const key = (name: string, keyCode: number) =>
      list.dispatchEvent(new KeyboardEvent("keydown", { key: name, keyCode, bubbles: true }));
    return { ...view, key };
  }

  it("is used with the keyboard: ArrowDown leaves the filter, the arrows and Enter choose", async () => {
    const view = await filteredList();

    view.key("ArrowDown", 40);
    view.key("Enter", 13);
    await view.settle();

    expect(view.disk.text).toBe(
      `formulas:\n  big: 1\n${board("groupBy:", "  property: rating", "  direction: ASC")}`,
    );
  });

  it("closes the list on Escape without a write", async () => {
    const view = await filteredList();

    view.key("ArrowDown", 40);
    view.key("Escape", 27);
    await view.settle();

    expect(document.querySelector(".group-list")).toBeNull();
    expect(document.activeElement).toBe(button(view.el));
    expect(view.disk.writes).toEqual([]);
  });

  it("does not write over a file that changed on disk and offers Edit base", async () => {
    const view = await shown();
    button(view.el)!.click();
    await view.settle();
    view.disk.text = `# changed\n${YAML}`;

    option("status").click();
    await view.settle();

    expect(view.disk.writes).toEqual([]);
    expect(view.alert()).toContain("the view was not changed");
    expect(view.el.querySelector('.column-failure [aria-label="Edit base"]')).not.toBeNull();
  });

  it.each([
    ["a groupBy that is a string", board("groupBy: author")],
    ["a groupOrder that is used later", SHARED_ORDER],
  ])("does not write %s and offers Edit base", async (_, text) => {
    const view = await shown(false, text);
    button(view.el)!.click();
    await view.settle();

    option("status").click();
    await view.settle();

    expect(view.disk.writes).toEqual([]);
    expect(view.alert()).toContain("cannot be changed here safely");
    expect(view.el.querySelector('.column-failure [aria-label="Edit base"]')).not.toBeNull();
  });

  it("is not offered while the YAML is edited", async () => {
    const view = await shown(true);

    view.el.querySelector<HTMLButtonElement>('[aria-label="Edit base"]')!.click();
    await view.settle();

    expect(button(view.el)).toBeNull();
  });
});
