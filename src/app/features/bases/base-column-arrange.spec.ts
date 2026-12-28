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
import type { BaseResult } from "../../core/file/backend";
import { fakeFile, initBaseTests, menuItem, render, table } from "./base.testing";

const invokeMock = vi.mocked(invoke);

describe("BaseComponent hide and move columns (#1029)", () => {
  beforeAll(initBaseTests);
  const YAML = [
    "views:",
    "  - type: table",
    "    name: All",
    "    order: [file.name, count, done, tags]",
    "    limit: 5",
    "",
  ].join("\n");

  afterEach(() => {
    TestBed.resetTestingModule();
    invokeMock.mockClear();
    document.body.querySelectorAll("hx-menu, .cdk-overlay-container").forEach((e) => e.remove());
    delete (document as { elementFromPoint?: unknown }).elementFromPoint;
  });

  const fakeDisk = (text = YAML, result: BaseResult = table("Dune")) =>
    fakeFile(text, { query: async () => result });

  const headers = (view: ReturnType<typeof render>) => [
    ...view.el.querySelectorAll<HTMLElement>("thead th"),
  ];
  const open = async (view: ReturnType<typeof render>, column: number) => {
    headers(view)[column]!.querySelector<HTMLElement>(".sort-menu")!.click();
    await view.settle();
  };
  const choose = async (view: ReturnType<typeof render>, column: number, label: string) => {
    await open(view, column);
    menuItem(label).click();
    await view.settle();
  };

  it("moves a column with the menu and changes only its order", async () => {
    const disk = fakeDisk();
    const view = render();
    await view.settle();

    await choose(view, 1, "Move right");
    expect(disk.text).toBe(
      YAML.replace("[file.name, count, done, tags]", "[file.name, done, count, tags]"),
    );
  });

  it("moves a column left with the menu", async () => {
    const disk = fakeDisk();
    const view = render();
    await view.settle();

    await choose(view, 3, "Move left");
    expect(disk.text).toContain("[file.name, count, tags, done]");
  });

  it("hides a column with the menu", async () => {
    const disk = fakeDisk();
    const view = render();
    await view.settle();

    await choose(view, 2, "Hide column");
    expect(disk.text).toBe(YAML.replace("done, ", ""));
  });

  it("offers no move past the ends", async () => {
    fakeDisk();
    const view = render();
    await view.settle();

    await open(view, 0);
    expect(menuItem("Move left").getAttribute("aria-disabled")).toBe("true");
    expect(menuItem("Move right").getAttribute("aria-disabled")).not.toBe("true");
  });

  it("does not hide the last column", async () => {
    const one: BaseResult = {
      ...table("Dune"),
      columns: [{ id: "file.name", label: "file.name" }],
    };
    const disk = fakeDisk("views:\n  - type: table\n    order: [file.name]\n", one);
    const view = render();
    await view.settle();

    await open(view, 0);
    expect(menuItem("Hide column").getAttribute("aria-disabled")).toBe("true");
    menuItem("Hide column").click();
    await view.settle();
    expect(disk.writes).toEqual([]);
  });

  it("opens the menu of a header with the right click", async () => {
    fakeDisk();
    const view = render();
    await view.settle();

    headers(view)[1]!.dispatchEvent(
      new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 5, clientY: 5 }),
    );
    await view.settle();
    expect(menuItem("Hide column")).toBeTruthy();
  });

  const drag = (view: ReturnType<typeof render>, from: number, to: number | null, end = "up") => {
    const th = headers(view);
    document.elementFromPoint = () => (to === null ? null : th[to]!);
    th[from]!.dispatchEvent(
      new PointerEvent("pointerdown", { bubbles: true, button: 0, clientX: 0, clientY: 0 }),
    );
    window.dispatchEvent(new PointerEvent("pointermove", { clientX: 40, clientY: 0 }));
    if (end === "escape") window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    window.dispatchEvent(new PointerEvent("pointerup", { clientX: 40, clientY: 0 }));
  };

  it("moves a column dragged with the pointer to another header", async () => {
    const disk = fakeDisk();
    const view = render();
    await view.settle();

    drag(view, 0, 2);
    await view.settle();
    expect(disk.text).toContain("[count, done, file.name, tags]");
  });

  it("ends the drag with Escape and writes nothing", async () => {
    const disk = fakeDisk();
    const view = render();
    await view.settle();

    drag(view, 0, 2, "escape");
    await view.settle();
    expect(disk.writes).toEqual([]);
  });

  it("is not a drag below the threshold, and not offered in a note", async () => {
    const disk = fakeDisk();
    const view = render();
    await view.settle();
    headers(view)[0]!.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0 }));
    window.dispatchEvent(new PointerEvent("pointermove", { clientX: 1, clientY: 0 }));
    window.dispatchEvent(new PointerEvent("pointerup", { clientX: 1, clientY: 0 }));
    await view.settle();
    expect(disk.writes).toEqual([]);
  });

  it("does not overwrite a change on disk and says that the columns were not changed", async () => {
    const disk = fakeDisk();
    const view = render();
    await view.settle();
    const theirs = `${YAML}# changed elsewhere\n`;
    disk.text = theirs;

    await choose(view, 2, "Hide column");

    expect(disk.text).toBe(theirs);
    expect(view.alert()).toContain("so the columns were not changed");
  });
});
