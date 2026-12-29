// @vitest-environment jsdom
import "@angular/compiler";
import { ApplicationRef, EnvironmentInjector, Injector, ViewChild } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ convertFileSrc: (path: string) => `asset://${path}` }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn() }));

import type { BaseResult } from "../../core/file/backend";
import { BASE_BLOCK_CLASS } from "../../core/markdown/plugins/base-fence.plugin";
import { BaseBlocks } from "./base-blocks";
import { BaseKanbanComponent } from "./base-kanban.component";
import { fakeFile, initBaseTests, menuItem, render, settle } from "./base.testing";

// The specs run without the compiler transform that registers signal queries.
ViewChild("board", { isSignal: true } as ViewChild)(BaseKanbanComponent.prototype, "board");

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

  describe("when an answer without the first column comes in between", () => {
    /** Atlas stands in Doing; the answer after the first one has no Backlog any more. */
    const shifting = async () => {
      let backlog = true;
      const atlas = board().rows[0]!;
      const query = async (): Promise<BaseResult> => {
        const group = (value: string, rows: number) => ({
          value: { type: "text" as const, value },
          rows,
          write: value,
        });
        const names = [...(backlog ? ["Backlog"] : []), "Doing", "Done", "Waiting"];
        const row = (name: string) => (name === "Doing" ? atlas : { ...atlas, path: `${name}.md` });
        return {
          ...board(),
          rows: names.map(row),
          grouping: {
            label: "Status",
            property: "status",
            groups: names.map((name) => group(name, 1)),
          },
        };
      };
      const files = fakeFile("views: []\n", {
        others: { "/vault/Atlas.md": NOTE },
        query,
        views: () => [{ name: "Board", type: "kanban" }],
      });
      const view = render();
      await view.settle();
      const column = (name: string) =>
        view.el.querySelector<HTMLElement>(`section[aria-label="${name}"]`)!;
      const answer = async () => {
        backlog = false;
        view.index.revision.set(1);
        await view.settle();
        expect(column("Backlog")).toBeNull();
      };
      return { files, view, column, answer };
    };

    it("Move to writes the chosen column", async () => {
      const { files, view, column, answer } = await shifting();
      column("Doing").querySelector<HTMLElement>(".card-menu")!.click();
      await view.settle();
      await answer();
      menuItem("Done").click();
      await view.settle();
      expect(files.others["/vault/Atlas.md"]).toBe(NOTE.replace("Planned", "Done"));
    });

    it("a drop writes the column below the pointer", async () => {
      const { files, view, column, answer } = await shifting();
      let below: Element = column("Doing");
      Object.assign(document, { elementFromPoint: () => below });
      try {
        const title = column("Doing").querySelector(".card-title")!;
        title.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, clientX: 100 }));
        window.dispatchEvent(new PointerEvent("pointermove", { clientX: 200 }));
        await answer();
        // Done has the place now that Doing had at the press.
        below = column("Done");
        window.dispatchEvent(new PointerEvent("pointerup", { clientX: 200 }));
        await view.settle();
      } finally {
        delete (document as { elementFromPoint?: unknown }).elementFromPoint;
      }
      expect(files.others["/vault/Atlas.md"]).toBe(NOTE.replace("Planned", "Done"));
    });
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
