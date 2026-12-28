// @vitest-environment jsdom
import "@angular/compiler";
import type { Type } from "@angular/core";
import { By } from "@angular/platform-browser";
import { HxDatePicker, HxInputNumber } from "@gravionlabs/helix-ui";
import { TestBed } from "@angular/core/testing";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
  convertFileSrc: (path: string) => `asset://${path}`,
}));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn() }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn(), ask: vi.fn() }));
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: vi.fn() }));

import { invoke } from "@tauri-apps/api/core";
import { BaseSourceService } from "../../core/editor/base-source.service";
import { fakeFile, initBaseTests, render, table } from "./base.testing";

const invokeMock = vi.mocked(invoke);

describe("BaseComponent filter bar", () => {
  beforeAll(initBaseTests);
  const YAML = [
    "# Books",
    "views:",
    "  - type: table",
    "    name: All # the main one",
    "    order: [file.name]",
    "",
  ].join("\n");

  afterEach(() => {
    TestBed.resetTestingModule();
    invokeMock.mockClear();
    document.body.querySelectorAll(".cdk-overlay-container").forEach((e) => e.remove());
  });

  /** A `.base` file on a disk; the table lists the notes the `filters` of the view let through. */
  const fakeDisk = (text = YAML) =>
    fakeFile(text, {
      query: async (source) => {
        const r = table("Dune");
        return { ...r, rows: source.includes("filters:") ? r.rows.slice(0, 1) : r.rows };
      },
      commands: {
        properties: (a) =>
          a["property"]
            ? [
                { value: "reading", count: 2 },
                { value: "done", count: 1 },
              ]
            : [
                { name: "status", count: 3, type: "text" },
                { name: "rating", count: 3, type: "number" },
                { name: "due", count: 2, type: "date" },
                { name: "done", count: 2, type: "checkbox" },
                { name: "topics", count: 2, type: "list" },
              ],
        list_folders: () => ["Books", "Books/Old", 'Say "hi" \\ there'],
        tags: () => [
          { tag: "book", count: 3 },
          { tag: "done", count: 1 },
        ],
      },
    });

  const toggle = (el: HTMLElement) => el.querySelector<HTMLButtonElement>(".filter-toggle")!;
  const bar = (el: HTMLElement) => el.querySelector<HTMLElement>("app-base-filter-bar");
  const rows = (el: HTMLElement) => [
    ...el.querySelectorAll<HTMLElement>("app-base-filter-bar .row"),
  ];
  const select = (row: HTMLElement, which: "kind" | "field" | "operator" | "value") =>
    row.querySelector<HTMLElement>(`hx-select.${which} [role=combobox]`)!;
  const option = (label: string) =>
    [...document.querySelectorAll<HTMLElement>("[role=option]")].find(
      (o) => o.textContent!.trim() === label,
    )!;
  const addCondition = (el: HTMLElement) =>
    el.querySelector<HTMLButtonElement>("app-base-filter-bar .add-condition")!;

  async function opened(text?: string) {
    const disk = fakeDisk(text);
    const view = render();
    await view.settle();
    toggle(view.el).click();
    await view.settle();
    return { ...view, disk };
  }

  /** Chooses `label` in the `which` select of row `index`. */
  async function choose(
    view: { el: HTMLElement; settle: () => Promise<void> },
    index: number,
    which: "kind" | "field" | "operator" | "value",
    label: string,
  ) {
    select(rows(view.el)[index]!, which).click();
    await view.settle();
    option(label).click();
    await view.settle();
  }

  it("offers Filter in the header, with the number of conditions of the view", async () => {
    const view = await opened(
      `${YAML}    filters:\n      and:\n        - file.hasTag("a")\n        - file.inFolder("b")\n`,
    );
    expect(toggle(view.el).textContent!.replace(/\s+/g, " ").trim()).toBe("Filter 2");
    expect(toggle(view.el).querySelector(".filter-count")!.textContent!.trim()).toBe("2");
    expect(toggle(view.el).getAttribute("aria-expanded")).toBe("true");
    expect(bar(view.el)!.getAttribute("role")).toBe("region");
    expect(rows(view.el)).toHaveLength(2);
    toggle(view.el).click();
    await view.settle();
    expect(bar(view.el)).toBeNull();
  });

  it("shows and hides the bar when the command asks for it", async () => {
    fakeDisk();
    const view = render();
    await view.settle();
    expect(bar(view.el)).toBeNull();

    TestBed.inject(BaseSourceService).requestFilterToggle();
    await view.settle();
    expect(bar(view.el)).not.toBeNull();
    expect(toggle(view.el).getAttribute("aria-expanded")).toBe("true");
    expect(invokeMock).toHaveBeenCalledWith("list_folders", expect.anything());

    TestBed.inject(BaseSourceService).requestFilterToggle();
    await view.settle();
    expect(bar(view.el)).toBeNull();
  });

  /** Like a pointer: the mousedown focuses the option and redraws; the click must still hit it. */
  async function pick(
    view: { el: HTMLElement; settle: () => Promise<void> },
    index: number,
    which: "kind" | "field" | "operator" | "value",
    label: string,
  ) {
    select(rows(view.el)[index]!, which).click();
    await view.settle();
    const target = option(label);
    target.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true }));
    target.focus();
    await view.settle();
    expect(target.isConnected).toBe(true);
    expect(option(label)).toBe(target);
    target.click();
    await view.settle();
  }

  it("takes over a folder, a property and an operator chosen after the option was focused (#1156)", async () => {
    const view = await opened();
    addCondition(view.el).click();
    await view.settle();
    await pick(view, 0, "value", 'Say "hi" \\ there');
    expect(view.disk.text).toContain("filters: ");
    expect(view.disk.text).toContain("file.inFolder(");

    addCondition(view.el).click();
    await view.settle();
    await pick(view, 1, "kind", "Property");
    await pick(view, 1, "field", "rating");
    await pick(view, 1, "operator", ">");
    expect(rows(view.el)[1]!.textContent).toContain(">");
    expect(select(rows(view.el)[1]!, "field").textContent).toContain("rating");
  });

  it("adds, changes and removes a folder and a tag condition; the YAML holds exactly the filters", async () => {
    const view = await opened();
    expect(view.cells()).toHaveLength(2);

    addCondition(view.el).click();
    await view.settle();
    expect(view.disk.writes).toEqual([]);
    await choose(view, 0, "value", "Books");
    expect(view.disk.text).toBe(`${YAML}    filters: 'file.inFolder("Books")'\n`);
    expect(view.cells()).toHaveLength(1);

    addCondition(view.el).click();
    await view.settle();
    await choose(view, 1, "kind", "Tag");
    await choose(view, 1, "value", "done");
    await choose(view, 1, "operator", "has not");
    expect(view.disk.text).toBe(
      `${YAML}    filters:\n      and:\n        - 'file.inFolder("Books")'\n        - '!file.hasTag("done")'\n`,
    );

    await choose(view, 0, "operator", "is not");
    expect(view.disk.text).toContain(`- '!file.inFolder("Books")'`);

    rows(view.el)[0]!.querySelector<HTMLButtonElement>(".remove")!.click();
    await view.settle();
    expect(view.disk.text).toBe(`${YAML}    filters: '!file.hasTag("done")'\n`);
    rows(view.el)[0]!.querySelector<HTMLButtonElement>(".remove")!.click();
    await view.settle();
    // The last row removes the key: the file is as it was.
    expect(view.disk.text).toBe(YAML);
    expect(view.cells()).toHaveLength(2);
    expect(view.disk.writes).toHaveLength(6);
  });

  it("shows a hand-written or as text with Edit base and never changes it", async () => {
    const filters = '    filters:\n      or:\n        - file.hasTag("a")\n        - rating > 3\n';
    const view = await opened(`${YAML}${filters}`);

    expect(toggle(view.el).textContent!.trim()).toBe("Filter");
    expect(rows(view.el)).toHaveLength(0);
    expect(addCondition(view.el)).toBeNull();
    const text = bar(view.el)!.querySelector(".unreadable code")!.textContent;
    expect(text).toBe('or:\n  - file.hasTag("a")\n  - rating > 3');
    const edit = [...bar(view.el)!.querySelectorAll("button")].find((b) =>
      b.textContent!.includes("Edit base"),
    );
    expect(edit).toBeTruthy();
    expect(view.disk.writes).toEqual([]);
  });

  it("shows the filters of the whole base read-only above the rows", async () => {
    const view = await opened(`filters: file.inFolder("Library")\n${YAML}`);
    expect(bar(view.el)!.querySelector(".base-filters code")!.textContent).toBe(
      'file.inFolder("Library")',
    );
    addCondition(view.el).click();
    await view.settle();
    await choose(view, 0, "value", "Books");
    expect(view.disk.text).toBe(
      `filters: file.inFolder("Library")\n${YAML}    filters: 'file.inFolder("Books")'\n`,
    );
  });

  /** Adds a Property row for `field` and returns its index. */
  async function addProperty(view: Awaited<ReturnType<typeof opened>>, field: string) {
    addCondition(view.el).click();
    await view.settle();
    const index = rows(view.el).length - 1;
    await choose(view, index, "kind", "Property");
    await choose(view, index, "field", field);
    return index;
  }

  /** Types `text` into the value field of row `index` and leaves it with Enter. */
  async function typeValue(view: Awaited<ReturnType<typeof opened>>, index: number, text: string) {
    const input = rows(view.el)[index]!.querySelector<HTMLInputElement>("hx-auto-complete input")!;
    input.value = text;
    input.dispatchEvent(new Event("input", { bubbles: true }));
    await view.settle();
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    await view.settle();
  }

  /** Sets the value of the `type` control of row `index` as its user would. */
  function control<T>(view: Awaited<ReturnType<typeof opened>>, type: Type<T>, index: number): T {
    const row = rows(view.el)[index]!;
    return view.fixture.debugElement
      .queryAll(By.directive(type))
      .find((d) => row.contains(d.nativeElement as Node))!.componentInstance as T;
  }

  /** The texts a row shows: its selects and its value field. */
  const shown = (row: HTMLElement) =>
    [
      ...row.querySelectorAll<HTMLElement>(
        "hx-select [role=combobox], hx-auto-complete input, hx-input-number input, hx-date-picker input",
      ),
    ].map((e) => (e instanceof HTMLInputElement ? e.value : e.textContent!.trim()));

  it("adds a text, a number, a date, a checkbox and a list condition; the table follows", async () => {
    const view = await opened();
    expect(view.cells()).toHaveLength(2);

    let i = await addProperty(view, "status");
    // Nothing is written while the value is typed.
    const input = rows(view.el)[i]!.querySelector<HTMLInputElement>("hx-auto-complete input")!;
    input.value = "read";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    await view.settle();
    expect(view.disk.writes).toEqual([]);
    await typeValue(view, i, "reading");
    expect(view.disk.text).toBe(`${YAML}    filters: 'status == "reading"'\n`);
    expect(view.cells()).toHaveLength(1);

    i = await addProperty(view, "rating");
    await choose(view, i, "operator", "≥");
    control(view, HxInputNumber, i).value.set(4);
    await view.settle();
    rows(view.el)
      [i]!.querySelector("hx-input-number input")!
      .dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    await view.settle();

    i = await addProperty(view, "due");
    await choose(view, i, "operator", "<");
    control(view, HxDatePicker, i).value.set(new Date(2026, 5, 10));
    await view.settle();

    // A checkbox has no value: its row is written once the property is chosen.
    i = await addProperty(view, "done");
    expect(shown(rows(view.el)[i]!)).toEqual(["Property", "done", "is checked"]);

    i = await addProperty(view, "topics");
    await choose(view, i, "operator", "contains");
    await typeValue(view, i, "book");

    i = await addProperty(view, "file.size");
    await choose(view, i, "operator", "is not empty");

    const filters = [
      `'status == "reading"'`,
      "'rating >= 4'",
      `'due < date("2026-06-10")'`,
      "done == true",
      `'topics.contains("book")'`,
      "'!file.size.isEmpty()'",
    ];
    expect(view.disk.text).toBe(
      `${YAML}    filters:\n      and:\n${filters.map((f) => `        - ${f}\n`).join("")}`,
    );
    expect(view.cells()).toHaveLength(1);
    expect(view.alert()).toBeNull();
  });

  it("reads every written condition back to the same row", async () => {
    const filters = [
      `'status == "reading"'`,
      "'rating >= 4'",
      `'due < date("2026-06-10")'`,
      "'done != true'",
      `'topics.contains("book")'`,
      "'!file.size.isEmpty()'",
    ];
    const view = await opened(
      `${YAML}    filters:\n      and:\n${filters.map((f) => `        - ${f}\n`).join("")}`,
    );
    expect(toggle(view.el).textContent!.replace(/\s+/g, " ").trim()).toBe("Filter 6");
    const texts = rows(view.el).map(shown);
    expect(texts[0]).toEqual(["Property", "status", "is", "reading"]);
    expect(texts[1]).toEqual(["Property", "rating", "≥", "4"]);
    expect(texts[2]!.slice(0, 3)).toEqual(["Property", "due", "<"]);
    expect(control(view, HxDatePicker, 2).value()).toEqual(new Date(2026, 5, 10));
    expect(texts[3]).toEqual(["Property", "done", "is not checked"]);
    expect(texts[4]).toEqual(["Property", "topics", "contains", "book"]);
    expect(texts[5]).toEqual(["Property", "file.size", "is not empty"]);

    // A change of one row writes the others as they were.
    await choose(view, 0, "operator", "is not");
    expect(view.disk.text).toBe(
      `${YAML}    filters:\n      and:\n${[`'status != "reading"'`, ...filters.slice(1)].map((f) => `        - ${f}\n`).join("")}`,
    );
  });

  it("offers a checkbox only is checked and is not checked", async () => {
    const view = await opened();
    const i = await addProperty(view, "done");
    select(rows(view.el)[i]!, "operator").click();
    await view.settle();
    const operators = [...document.querySelectorAll<HTMLElement>("[role=option]")].map((o) =>
      o.textContent!.trim(),
    );
    expect(operators).toEqual(["is checked", "is not checked"]);
  });

  it("offers the values of the property, and a chosen one is written at once", async () => {
    const view = await opened();
    const i = await addProperty(view, "status");
    rows(view.el)[i]!.querySelector<HTMLButtonElement>(".hx-auto-complete-dropdown")!.click();
    await view.settle();
    expect(invokeMock).toHaveBeenCalledWith("properties", { folder: null, property: "status" });
    const values = [...document.querySelectorAll<HTMLElement>(".hx-auto-complete-option")];
    expect(values.map((o) => o.textContent!.trim())).toEqual(["reading", "done"]);
    values[1]!.click();
    await view.settle();
    expect(view.disk.text).toBe(`${YAML}    filters: 'status == "done"'\n`);
  });

  it("is used with the keyboard", async () => {
    const view = await opened();

    addCondition(view.el).click();
    await view.settle();
    // The new row takes the focus.
    expect(document.activeElement).toBe(select(rows(view.el)[0]!, "kind"));

    const value = select(rows(view.el)[0]!, "value");
    value.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
    await view.settle();
    const filter = document.querySelector<HTMLInputElement>(".hx-select-filter")!;
    filter.value = "Old";
    filter.dispatchEvent(new Event("input"));
    await view.settle();
    filter.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
    await view.settle();
    const list = document.querySelector<HTMLElement>(".hx-select-list")!;
    expect(document.activeElement).toBe(list);
    // The CDK listbox reads `keyCode`.
    const key = (name: string, keyCode: number) =>
      list.dispatchEvent(new KeyboardEvent("keydown", { key: name, keyCode, bubbles: true }));
    key("ArrowDown", 40);
    key("Enter", 13);
    await view.settle();
    expect(view.disk.text).toBe(`${YAML}    filters: 'file.inFolder("Books/Old")'\n`);
  });

  it("does not overwrite a change on disk and says that the filter was not saved", async () => {
    const view = await opened();
    const theirs = `${YAML}# changed elsewhere\n`;
    view.disk.text = theirs;

    addCondition(view.el).click();
    await view.settle();
    await choose(view, 0, "value", "Books");

    expect(view.disk.text).toBe(theirs);
    expect(view.alert()).toContain("so the filter was not saved");
  });
});
