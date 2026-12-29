// @vitest-environment jsdom
import "@angular/compiler";
import { computed, signal } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ convertFileSrc: (path: string) => `asset://${path}` }));

import type { BaseCellEdits } from "./base-cell-edits";
import type { BaseColumnArrange } from "./base-column-arrange";
import type { BaseColumnPicker } from "./base-column-picker";
import type { BaseNoteNaming } from "./base-note-naming";
import type { ViewCell, ViewRow } from "./base-rows";
import type { BaseSorting } from "./base-sorting";
import { BaseTableComponent } from "./base-table.component";
import { initBaseTests, overrideBaseComponents, settle } from "./base.testing";

describe("BaseTableComponent", () => {
  beforeAll(initBaseTests);

  const cell = (text: string, links: Partial<ViewCell> = {}): ViewCell => ({
    text,
    checked: null,
    note: null,
    url: null,
    html: null,
    image: null,
    icon: null,
    failed: false,
    edit: null,
    ...links,
  });

  const rows: ViewRow[] = [
    {
      key: "note Dune.md",
      group: null,
      path: "Dune.md",
      title: "Dune",
      properties: [],
      cover: null,
      cells: [
        cell("Dune"),
        cell("web", { url: "https://example.com" }),
        cell("Herbert", { note: "Herbert.md" }),
      ],
    },
  ];

  async function render(canAddColumn: boolean, extra: Record<string, unknown> = {}) {
    const sorting = {
      menuLabel: "Sort",
      field: signal(null),
      order: signal(1),
      menuItems: computed(() => []),
      rememberShift: vi.fn(),
      openMenu: vi.fn(),
      headerContextMenu: vi.fn(),
      sortBy: vi.fn(),
    };
    const arrange = { press: vi.fn() };
    const picker = { options: signal([]), open: vi.fn() };
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({});
    overrideBaseComponents();
    const fixture = TestBed.createComponent(BaseTableComponent);
    const inputs = {
      rows,
      columns: ["Name", "Source", "Author"].map((header, i) => ({ field: `c${i}`, header })),
      name: "Library",
      canAddColumn,
      sorting: sorting as unknown as BaseSorting,
      arrange: arrange as unknown as BaseColumnArrange,
      picker: picker as unknown as BaseColumnPicker,
      cellEdits: {} as BaseCellEdits,
      noteNaming: { naming: signal(null), error: signal(null) } as unknown as BaseNoteNaming,
      ...extra,
    };
    for (const [name, value] of Object.entries(inputs)) fixture.componentRef.setInput(name, value);
    const opened = vi.fn();
    const openedUrl = vi.fn();
    fixture.componentInstance.opened.subscribe(opened);
    fixture.componentInstance.openedUrl.subscribe(openedUrl);
    await settle(fixture);
    const el = fixture.nativeElement as HTMLElement;
    return { el, sorting, arrange, picker, opened, openedUrl };
  }

  const sum = (text: string, failed = false) => ({ name: "Sum", cell: cell(text, { failed }) });
  const heading = (summaries: ReturnType<typeof sum>[] | (ReturnType<typeof sum> | null)[]) => ({
    ...rows[0]!,
    key: "group 0",
    cells: [],
    group: { label: "State", value: "open", count: 1, summaries },
  });
  const texts = (el: HTMLElement, selector: string) =>
    [...el.querySelectorAll(selector)].map((e) => e.textContent!.replace(/\s+/g, ""));

  it("shows name and value below the columns that have a summary", async () => {
    const summaries = [null, sum("12"), sum("no such function", true)];
    const { el } = await render(false, { summaries });
    expect(texts(el, "tfoot td")).toEqual(["", "Sum12", "SumError:nosuchfunction"]);
  });

  it("has no footer without summaries", async () => {
    const { el } = await render(false);
    expect(el.querySelector("tfoot")).toBeNull();
  });

  it("shows the summaries of a group beside its heading, below their columns", async () => {
    const { el } = await render(false, { rows: [heading([null, sum("5"), null]), ...rows] });
    expect(texts(el, "th.group")).toEqual(["State:open1"]);
    expect(el.querySelector("th.group")!.getAttribute("colspan")).toBe("1");
    expect(texts(el, "td.group-summary")).toEqual(["Sum5", ""]);
  });

  it("puts the summary of the first column into the heading", async () => {
    const { el } = await render(false, { rows: [heading([sum("3"), null, null]), ...rows] });
    expect(texts(el, "th.group")).toEqual(["State:open1Sum3"]);
    expect(texts(el, "td.group-summary")).toEqual(["", ""]);
  });

  it("draws the headers and the cells of its inputs", async () => {
    const { el } = await render(false);
    const headers = [...el.querySelectorAll("thead th")].map((th) => th.textContent!.trim());
    expect(headers).toHaveLength(3);
    expect(headers[0]).toContain("Name");
    expect(el.querySelector("tbody td")!.textContent!.trim()).toBe("Dune");
    expect(el.querySelector(".add-column")).toBeNull();
  });

  it("puts the + into the last header only", async () => {
    const { el, picker } = await render(true);
    const last = el.querySelectorAll("thead th")[2]!;
    expect(el.querySelectorAll(".add-column")).toHaveLength(1);
    last.querySelector<HTMLButtonElement>(".add-column")!.click();
    expect(picker.open).toHaveBeenCalled();
  });

  it("passes a press on a header to the sorting and the column drag", async () => {
    const { el, sorting, arrange } = await render(false);
    el.querySelector("thead th")!.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    expect(sorting.rememberShift).toHaveBeenCalled();
    expect(arrange.press).toHaveBeenCalled();
  });

  it("tells which file and which address were chosen", async () => {
    const { el, opened, openedUrl } = await render(false);
    const links = [...el.querySelectorAll<HTMLElement>("tbody button")];
    links.forEach((link) => link.click());
    expect(openedUrl).toHaveBeenCalledWith("https://example.com");
    expect(opened).toHaveBeenCalledWith("Herbert.md");
  });
});
