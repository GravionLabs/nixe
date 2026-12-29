// @vitest-environment jsdom
import "@angular/compiler";
import { beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn() }));

import type { BaseResult } from "../../core/file/backend";
import { fakeBackend, initBaseTests, render } from "./base.testing";

describe("BaseComponent formula cells", () => {
  beforeAll(initBaseTests);
  const link = (text: string, path: string | null, url: string | null = null) => ({
    type: "link" as const,
    value: { text, path, url },
  });
  const formulas: BaseResult = {
    view: null,
    columns: ["a", "b", "c", "d", "e"].map((n) => ({ id: `formula.${n}`, label: n })),
    rows: [
      {
        path: "Row.md",
        note: true,
        cover: null,
        cells: [
          { type: "error", value: "unknown formula `x`" },
          link("Emma", "books/Emma.md"),
          link("Site", null, "https://example.org"),
          link("Cover", "cover.png"),
          link("Ghost", null),
        ],
      },
    ],
    grouping: null,
    cards: null,
    unsupported: [],
  };

  async function shown() {
    fakeBackend(async () => formulas);
    const view = render();
    await view.settle();
    const buttons = [...view.el.querySelectorAll<HTMLButtonElement>("tbody button")];
    return { ...view, buttons };
  }

  it("shows the error of a cell in that cell and the other cells beside it", async () => {
    const view = await shown();
    expect(view.cells()).toEqual([
      ["Error: unknown formula `x`", "Emma", "Site", "Cover", "Ghost"],
    ]);
    expect(view.alert()).toBeNull();
  });

  it("opens the note and the address of a link; other links are text", async () => {
    const view = await shown();
    expect(view.buttons.map((b) => b.textContent!.trim())).toEqual(["Emma", "Site"]);
    view.buttons[0]!.click();
    await view.settle();
    expect(view.tabs.openPreview).toHaveBeenCalledWith("/vault/books/Emma.md");
    view.buttons[1]!.click();
    await view.settle();
    expect(view.opener.urls).toEqual(["https://example.org"]);
  });

  it("shows a notice when an address cannot be opened", async () => {
    const view = await shown();
    vi.spyOn(view.opener, "openUrl").mockRejectedValue("not allowed");
    view.buttons[1]!.click();
    await view.settle();
    expect(view.tabs.notice()).toBe("not allowed");
  });

  it.each([
    ["table", "tbody td", {}],
    [
      "cards",
      ".card dd",
      { cards: { image: false, imageFit: "cover", imageAspectRatio: 1, cardSize: 200 } },
    ],
    [
      "kanban",
      ".board-column dd",
      { kanban: { image: false, imageFit: "cover", imageAspectRatio: 1, columnWidth: 300 } },
    ],
    ["list", ".items li", { list: { markers: "bullet", indentProperties: false, separator: "," } }],
  ] as const)("shows the HTML of a formula in a %s and opens its links", async (_, place, kind) => {
    const source = '<b>bold</b> <a href="https://example.org">web</a> <a href="Emma">note</a>';
    // The first value of a card on a board is its title.
    const title = "kanban" in kind ? [{ type: "text" as const, value: "Title" }] : [];
    fakeBackend(async () => ({
      ...formulas,
      columns: [...title.map(() => ({ id: "t", label: "t" })), { id: "formula.x", label: "x" }],
      rows: [{ ...formulas.rows[0]!, cells: [...title, { type: "html", value: source }] }],
      ...kind,
    }));
    const view = render();
    await view.settle();
    const cell = view.el.querySelector(place)!;
    expect(cell.querySelector("b")!.textContent).toBe("bold");
    const [web, note] = cell.querySelectorAll("a");
    web!.click();
    note!.click();
    await view.settle();
    expect(view.opener.urls).toEqual(["https://example.org"]);
    expect(view.tabs.openPreview).toHaveBeenCalledWith("/vault/books/Emma.md");
    expect(view.tabs.openPreview).toHaveBeenCalledTimes(1);

    // Beside a link the HTML is part of the card, which opens its note.
    cell.querySelector("b")!.click();
    await view.settle();
    const opened = view.tabs.openPreview.mock.calls.map(([path]) => path);
    expect(opened.slice(1)).toEqual(place.endsWith(" dd") ? ["/vault/Row.md"] : []);
  });

  it.each([
    ["table", "tbody td", {}],
    [
      "cards",
      ".card dd",
      { cards: { image: false, imageFit: "cover", imageAspectRatio: 1, cardSize: 200 } },
    ],
    ["list", ".items li", { list: { markers: "bullet", indentProperties: false, separator: "," } }],
  ] as const)("shows the image of a formula in a %s", async (_, place, kind) => {
    const address = "https://example.org/a.png";
    const image = { text: address, image: { type: "url", value: address } };
    fakeBackend(async () => ({
      ...formulas,
      columns: [{ id: "formula.x", label: "x" }],
      rows: [{ ...formulas.rows[0]!, cells: [{ type: "image", value: image }] }],
      ...kind,
    }));
    const view = render();
    await view.settle();
    const img = view.el.querySelector(`${place} img`)!;
    expect(img.getAttribute("src")).toBe(address);
    expect(img.getAttribute("alt")).toBe("a.png");
  });

  it.each([
    ["table", "tbody td", {}],
    [
      "cards",
      ".card dd",
      { cards: { image: false, imageFit: "cover", imageAspectRatio: 1, cardSize: 200 } },
    ],
    ["list", ".items li", { list: { markers: "bullet", indentProperties: false, separator: "," } }],
  ] as const)("shows the icon of a formula in a %s", async (_, place, kind) => {
    fakeBackend(async () => ({
      ...formulas,
      columns: [{ id: "formula.x", label: "x" }],
      rows: [{ ...formulas.rows[0]!, cells: [{ type: "icon", value: "arrow-right" }] }],
      ...kind,
    }));
    const view = render();
    await view.settle();
    await vi.waitFor(async () => {
      await view.settle();
      expect(view.el.querySelector(`${place} app-base-icon svg`)).not.toBeNull();
    });
    const icon = view.el.querySelector(`${place} app-base-icon`)!;
    expect(icon.getAttribute("aria-label")).toBe("arrow-right");
  });

  it("opens the note of a card with a click on its icon", async () => {
    fakeBackend(async () => ({
      ...formulas,
      columns: [{ id: "formula.x", label: "x" }],
      rows: [{ ...formulas.rows[0]!, cells: [{ type: "icon", value: "star" }] }],
      cards: { image: false, imageFit: "cover", imageAspectRatio: 1, cardSize: 200 },
    }));
    const view = render();
    await view.settle();
    view.el.querySelector<HTMLElement>(".card dd app-base-icon")!.click();
    await view.settle();
    expect(view.tabs.openPreview).toHaveBeenCalledWith("/vault/Row.md");
  });
});
