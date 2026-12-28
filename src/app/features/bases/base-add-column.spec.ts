// @vitest-environment jsdom
import "@angular/compiler";
import { TestBed } from "@angular/core/testing";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
  convertFileSrc: (path: string) => `asset://${path}`,
}));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn() }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn(), ask: vi.fn() }));
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: vi.fn() }));

import { invoke } from "@tauri-apps/api/core";
import type { BaseResult } from "../../core/file/backend";
import { BaseSourceService } from "../../core/editor/base-source.service";
import { fakeBackend, fakeFile, initBaseTests, onlyFileName, render, table } from "./base.testing";

const invokeMock = vi.mocked(invoke);

describe("BaseComponent add a column", () => {
  beforeAll(initBaseTests);
  const YAML = [
    "# Books",
    "views:",
    "  - type: table",
    "    name: All # the main one",
    "    order:",
    "      - file.name",
    "      - count",
    "    custom: kept",
    "",
  ].join("\n");

  afterEach(() => {
    TestBed.resetTestingModule();
    invokeMock.mockClear();
    document.body.querySelectorAll("hx-popover, .cdk-overlay-container").forEach((e) => e.remove());
  });

  /** A `.base` file on a disk, the properties of the vault, and a table of the file. */
  const fakeDisk = (text = YAML, result: () => BaseResult = () => table("Dune")) =>
    fakeFile(text, {
      query: async () => {
        const r = result();
        return {
          ...r,
          columns: r.columns.map((c) => ({
            ...c,
            property: c.id === "count" ? "count" : c.property,
          })),
        };
      },
      commands: {
        properties: () => [
          { name: "status", count: 9, type: "text" },
          { name: "Count", count: 5, type: "number" },
          { name: "rating", count: 2, type: "number" },
        ],
      },
    });

  const plus = (el: HTMLElement) => el.querySelector<HTMLButtonElement>("thead .add-column");
  const options = () =>
    [...document.querySelectorAll<HTMLElement>(".column-list .hx-listbox-option")].map((o) =>
      o.textContent!.trim(),
    );
  const option = (label: string) =>
    [...document.querySelectorAll<HTMLElement>(".column-list .hx-listbox-option")].find(
      (o) => o.textContent!.trim() === label,
    )!;

  async function opened(text?: string, result?: () => BaseResult) {
    const disk = fakeDisk(text, result);
    const view = render();
    await view.settle();
    plus(view.el)!.click();
    await view.settle();
    return { ...view, disk };
  }

  it("ends the last header with a + that lists what can be added, without the shown columns", async () => {
    const view = await opened();

    const headers = [...view.el.querySelectorAll("thead th")];
    expect(headers.at(-1)!.querySelector(".add-column")).not.toBeNull();
    expect(plus(view.el)!.getAttribute("aria-label")).toBe("Add column");
    expect(options()[0]).toBe("status");
    expect(options()).toContain("rating");
    expect(options()).toContain("file.mtime");
    // Shown already: `count` (also as `Count`), `file.name`, `done`, `tags`.
    expect(options()).not.toContain("Count");
    expect(options()).not.toContain("file.name");
  });

  it("appends the chosen column to order: the YAML holds exactly that change", async () => {
    const view = await opened();

    option("status").click();
    await view.settle();

    expect(view.disk.writes).toEqual([
      YAML.replace("      - count\n", "      - count\n      - status\n"),
    ]);
    expect(invokeMock).toHaveBeenCalledWith(
      "replace_text_file",
      expect.objectContaining({ path: "/vault/Library.base", expected: YAML }),
    );
    expect(view.el.querySelector(".column-failure")).toBeNull();
  });

  it("gives a base without order the file name and the column; the hint names the +", async () => {
    const text = "views:\n  - type: table\n";
    const view = await opened(text, onlyFileName);
    expect(view.el.querySelector(".hint")!.textContent).toContain("+");

    option("file.size").click();
    await view.settle();

    expect(view.disk.text).toBe("views:\n  - type: table\n    order: [file.name, file.size]\n");
  });

  it("offers the formulas of the base", async () => {
    await opened(`formulas:\n  total: count * 2\n${YAML}`);
    expect(options()).toContain("formula.total");
  });

  it("refuses a file it cannot change safely, writes nothing and points to Edit base", async () => {
    const text =
      "views:\n  - type: table\n    order: [\n      file.name, # first\n      count\n    ]\n";
    const view = await opened(text);

    option("status").click();
    await view.settle();

    expect(view.disk.writes).toEqual([]);
    expect(view.disk.text).toBe(text);
    const failure = view.el.querySelector<HTMLElement>(".column-failure")!;
    expect(failure.textContent).toContain("Edit base");
    failure.querySelector<HTMLButtonElement>("button")!.click();
    await view.settle();
    expect(view.el.querySelector("app-base-source")).not.toBeNull();
  });

  it("refuses invalid YAML and leaves the file as it is", async () => {
    const text = "views:\n  - type: table\nviews: []\n";
    const view = await opened(text);

    option("status").click();
    await view.settle();

    expect(view.disk.text).toBe(text);
    expect(invokeMock).not.toHaveBeenCalledWith("replace_text_file", expect.anything());
    expect(view.el.querySelector(".column-failure")!.textContent).toContain("not valid");
  });

  it("does not overwrite a change on disk made after the view was read", async () => {
    const view = await opened();
    const theirs = `${YAML}# changed elsewhere\n`;
    view.disk.text = theirs;

    option("status").click();
    await view.settle();

    expect(view.disk.text).toBe(theirs);
    expect(view.el.querySelector(".column-failure")!.textContent).toContain("changed on disk");
  });

  it("adds the same column again after a change on disk", async () => {
    const view = await opened();
    const theirs = `${YAML}# changed elsewhere\n`;
    view.disk.text = theirs;
    option("status").click();
    await view.settle();
    expect(view.disk.text).toBe(theirs);

    plus(view.el)!.click();
    await view.settle();
    option("status").click();
    await view.settle();

    expect(view.disk.writes).toEqual([
      theirs.replace("      - count\n", "      - count\n      - status\n"),
    ]);
    expect(view.el.querySelector(".column-failure")).toBeNull();
    expect(option("status")?.getAttribute("aria-selected")).not.toBe("true");
  });

  it("applies the change to the text of the YAML editor and saves it with it", async () => {
    const disk = fakeDisk();
    const view = render();
    await view.settle();
    // The YAML was opened once: the tab holds its text.
    view.el.querySelector<HTMLButtonElement>(".source-toggle button")!.click();
    await view.settle();
    view.el.querySelector<HTMLButtonElement>(".source-toggle button")!.click();
    await view.settle();
    TestBed.inject(BaseSourceService).change(YAML.replace("custom: kept", "custom: typed"));
    plus(view.el)!.click();
    await view.settle();

    option("status").click();
    await view.settle();

    expect(disk.text).toBe(
      YAML.replace("custom: kept", "custom: typed").replace(
        "      - count\n",
        "      - count\n      - status\n",
      ),
    );
  });

  it("is used with the keyboard: ArrowDown leaves the filter, the arrows and Enter choose", async () => {
    const view = await opened();
    const filter = document.querySelector<HTMLInputElement>(".column-list .hx-listbox-filter")!;
    filter.value = "rat";
    filter.dispatchEvent(new Event("input"));
    await view.settle();
    expect(options()).toEqual(["rating"]);

    filter.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
    await view.settle();
    const list = document.querySelector<HTMLElement>(".column-list [role='listbox']")!;
    expect(document.activeElement).toBe(list);
    // The CDK listbox reads `keyCode`.
    const key = (name: string, keyCode: number) =>
      list.dispatchEvent(new KeyboardEvent("keydown", { key: name, keyCode, bubbles: true }));
    key("ArrowDown", 40);
    key("Enter", 13);
    await view.settle();

    expect(view.disk.text).toBe(YAML.replace("      - count\n", "      - count\n      - rating\n"));
  });

  it("offers no + in a cards view", async () => {
    fakeDisk(YAML, () => ({
      ...table("Dune"),
      cards: { image: false, imageFit: "cover", imageAspectRatio: 1, cardSize: 200 },
    }));
    const view = render();
    await view.settle();
    expect(view.el.querySelector(".add-column")).toBeNull();
  });
});

describe("BaseComponent hint", () => {
  beforeEach(() => {
    invokeMock.mockReset();
  });
  afterEach(() => {
    TestBed.resetTestingModule();
  });

  it("hints how to extend a base whose view lists only the file name, with Edit base", async () => {
    fakeBackend(async () => onlyFileName(), undefined, { is_utf8_file: () => true });
    const view = render();
    await view.settle();

    const hint = view.el.querySelector<HTMLElement>(".hint");
    expect(hint?.textContent).toContain("YAML");
    const button = hint!.querySelector<HTMLButtonElement>("button")!;
    expect(button.textContent!.trim()).toBe("Edit base");

    // The button opens the YAML editor of the tab; the hint is not shown while it is edited.
    button.click();
    await view.settle();
    expect(view.el.querySelector("app-base-source")).not.toBeNull();
    expect(view.el.querySelector(".hint")).toBeNull();
  });

  it("hides the hint once the view has columns of its own", async () => {
    fakeBackend(async () => table("Dune"));
    const view = render();
    await view.settle();

    expect(view.cells()[0]![0]).toBe("Dune");
    expect(view.el.querySelector(".hint")).toBeNull();
  });
});
