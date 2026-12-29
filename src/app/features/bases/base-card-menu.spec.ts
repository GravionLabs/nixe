// @vitest-environment jsdom
import "@angular/compiler";
import { ApplicationRef, EnvironmentInjector, Injector } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ convertFileSrc: (path: string) => `asset://${path}` }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn() }));

import type { BaseResult } from "../../core/file/backend";
import { BASE_BLOCK_CLASS } from "../../core/markdown/plugins/base-fence.plugin";
import { BaseBlocks } from "./base-blocks";
import { fakeFile, initBaseTests, menuItem, render, settle } from "./base.testing";

const NOTE = "---\nstatus: Planned\n---\n";

const board = (): BaseResult => ({
  view: "Board",
  columns: [{ id: "file.name", label: "file.name", property: null }],
  rows: [
    { path: "Atlas.md", note: true, cover: null, cells: [{ type: "text", value: "Atlas" }] },
    { path: "map.png", note: false, cover: null, cells: [{ type: "text", value: "map.png" }] },
  ],
  grouping: {
    label: "Status",
    property: "status",
    groups: [
      { value: { type: "text", value: "Planned" }, rows: 1, write: "Planned" },
      { value: { type: "text", value: "Done" }, rows: 0, write: "Done" },
      { value: { type: null, value: null }, rows: 1, write: null },
    ],
  },
  cards: null,
  kanban: { image: false, imageFit: "cover", imageAspectRatio: 1, columnWidth: 300 },
  unsupported: [],
});

describe("the menu of a card on the board", () => {
  beforeAll(initBaseTests);
  afterEach(() => {
    TestBed.resetTestingModule();
    document.body.querySelectorAll("hx-menu, .cdk-overlay-container").forEach((e) => e.remove());
  });

  const disk = () =>
    fakeFile("views: []\n", {
      others: { "/vault/Atlas.md": NOTE },
      query: async () => board(),
      views: () => [{ name: "Board", type: "kanban" }],
    });
  const buttons = (el: Element) =>
    [...el.querySelectorAll(".card-menu")].map((b) => b.getAttribute("aria-label"));

  it("moves the note with the button and with a right click, and offers no menu for another file", async () => {
    const files = disk();
    const view = render();
    await view.settle();
    expect(buttons(view.el)).toEqual(["Menu of Atlas"]);

    view.el.querySelector<HTMLElement>(".card-menu")!.click();
    await view.settle();
    menuItem("Done").click();
    await view.settle();
    expect(files.others["/vault/Atlas.md"]).toBe(NOTE.replace("Planned", "Done"));
    const column = view.el.querySelectorAll("section")[1]!;
    expect(column.querySelector(".card-title")!.textContent!.trim()).toBe("Atlas");

    const click = new MouseEvent("contextmenu", { bubbles: true, cancelable: true });
    column.querySelector(".card-title")!.dispatchEvent(click);
    await view.settle();
    expect(click.defaultPrevented).toBe(true);
    menuItem("No value").click();
    await view.settle();
    expect(files.others["/vault/Atlas.md"]).toBe("---\nstatus:\n---\n");
  });

  it("leaves the keys and the right click of a card that cannot be moved alone", async () => {
    disk();
    const view = render();
    await view.settle();
    const title = view.el.querySelectorAll(".card-title")[1]!;
    const init = { bubbles: true, cancelable: true };
    for (const event of [
      new KeyboardEvent("keydown", { ...init, key: "Enter" }),
      new KeyboardEvent("keydown", { ...init, key: "F10", shiftKey: true }),
      new MouseEvent("contextmenu", init),
    ]) {
      title.dispatchEvent(event);
      expect(event.defaultPrevented).toBe(false);
    }
    await view.settle();
    expect(document.querySelector("[role=menuitem]")).toBeNull();
  });

  it("is there in the live preview and not in the reading view of a note", async () => {
    disk();
    render();
    const app = TestBed.inject(ApplicationRef);
    const blocks = new BaseBlocks(
      app,
      TestBed.inject(EnvironmentInjector),
      TestBed.inject(Injector),
    );
    const page = document.createElement("div");
    page.innerHTML = `<div class="${BASE_BLOCK_CLASS}" data-base="views"></div><div></div>`;
    const [reading, live] = [...page.children] as HTMLElement[];
    blocks.mount(page, "/vault/Home.md");
    blocks.show(live!, { source: "views" }, 0, "/vault/Home.md");
    await settle();
    app.tick();

    expect([reading, live].map((el) => el!.querySelectorAll("article").length)).toEqual([2, 2]);
    expect(buttons(reading!)).toEqual([]);
    expect(buttons(live!)).toEqual(["Menu of Atlas"]);
    blocks.dispose();
  });
});
