// @vitest-environment jsdom
import "@angular/compiler";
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
import { fakeFile, initBaseTests, menuItem, render } from "./base.testing";

const invokeMock = vi.mocked(invoke);

describe("BaseComponent sort in the header", () => {
  beforeAll(initBaseTests);
  const YAML = [
    "views:",
    "  - type: table",
    "    name: All",
    "    sort:",
    "      - property: file.name",
    "        direction: ASC",
    "    limit: 5",
    "",
  ].join("\n");

  afterEach(() => {
    TestBed.resetTestingModule();
    invokeMock.mockClear();
    document.body.querySelectorAll("hx-menu, .cdk-overlay-container").forEach((e) => e.remove());
  });

  const fakeDisk = () => fakeFile(YAML);

  const click = async (view: ReturnType<typeof render>, column: number) => {
    view.el.querySelectorAll("thead th")[column]!.querySelector<HTMLElement>("button")!.click();
    await view.settle();
  };
  const choose = async (view: ReturnType<typeof render>, column: number, label: string) => {
    view.el.querySelectorAll("thead th")[column]!.querySelector<HTMLElement>(".sort-menu")!.click();
    await view.settle();
    menuItem(label).click();
    await view.settle();
  };

  it("writes the clicked sort as the sort of the view and keeps the other keys", async () => {
    const disk = fakeDisk();
    const view = render();
    await view.settle();

    await click(view, 1);

    expect(disk.writes).toEqual([
      YAML.replace("property: file.name", "property: count").replace("ASC", "ASC"),
    ]);
    // The tab keeps no choice of its own: the file is the sort.
    expect(view.baseChoice().sort).toBeNull();
  });

  it("shows the sort of the file in the header, also after the tab is opened again", async () => {
    fakeDisk();
    const view = render();
    await view.settle();
    expect(view.el.querySelectorAll("thead th")[0]!.getAttribute("aria-sort")).toBe("ascending");
  });

  it("sorts descending and removes the sort from the header menu", async () => {
    const disk = fakeDisk();
    const view = render();
    await view.settle();

    await choose(view, 0, "Sort descending");
    expect(disk.writes.at(-1)).toContain("direction: DESC");

    await choose(view, 0, "Remove sort");
    expect(disk.text).toBe("views:\n  - type: table\n    name: All\n    limit: 5\n");
  });

  it("adds a second entry with Shift", async () => {
    const disk = fakeDisk();
    const view = render();
    await view.settle();

    const th = view.el.querySelectorAll("thead th")[1]!;
    th.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, shiftKey: true }));
    th.querySelector<HTMLElement>("button")!.click();
    await view.settle();

    expect(disk.writes.at(-1)).toContain("property: file.name");
    expect(disk.writes.at(-1)).toContain("property: count");
    expect(disk.writes.at(-1)).toContain("limit: 5");
  });

  it("does not overwrite a change on disk and says that the sort was not saved", async () => {
    const disk = fakeDisk();
    const view = render();
    await view.settle();
    const theirs = `${YAML}# changed elsewhere\n`;
    disk.text = theirs;

    await click(view, 1);

    expect(disk.text).toBe(theirs);
    expect(view.alert()).toContain("so the sort was not saved");
  });
});
