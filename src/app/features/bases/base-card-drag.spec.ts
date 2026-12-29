// @vitest-environment jsdom
import "@angular/compiler";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { BaseCardDrag } from "./base-card-drag";

const CARD = { path: "a.md", title: "A" };

describe("BaseCardDrag", () => {
  let board: HTMLElement;
  let below: Element | null;
  let drops: [string, number][];
  let clicks: number;
  let drag: BaseCardDrag;

  beforeEach(() => {
    vi.useFakeTimers();
    document.body.innerHTML = `<div id="board">
      <section data-column="0"><button class="card-title"></button><button class="card-menu"></button></section>
      <section data-column="1"><ul></ul></section></div>`;
    board = document.querySelector("#board")!;
    board.getBoundingClientRect = () => ({ left: 0, right: 400 }) as DOMRect;
    below = null;
    Object.assign(document, { elementFromPoint: () => below });
    drops = [];
    clicks = 0;
    document.querySelector(".card-title")!.addEventListener("click", () => clicks++);
    drag = new BaseCardDrag(
      () => board,
      (path, column) => drops.push([path, column]),
    );
  });
  afterEach(() => {
    drag.cancel();
    delete (document as { elementFromPoint?: unknown }).elementFromPoint;
    vi.useRealTimers();
  });

  const column = (index: number) => board.querySelector(`[data-column="${index}"]`)!;
  const title = () => board.querySelector<HTMLElement>(".card-title")!;
  const press = (init: PointerEventInit = {}, on: Element = title()) => {
    on.addEventListener("pointerdown", (e) => drag.press(e as PointerEvent, CARD, 0), {
      once: true,
    });
    on.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, clientX: 100, ...init }));
  };
  const move = (clientX: number, over: Element | null) => {
    below = over;
    window.dispatchEvent(new PointerEvent("pointermove", { clientX }));
  };
  /** The browser sends a click after the release. */
  const release = () => {
    window.dispatchEvent(new PointerEvent("pointerup", { clientX: 200 }));
    title().click();
  };

  it("drops a card on another column without a click", () => {
    press();
    move(200, column(1).querySelector("ul"));
    expect(drag.dragged()).toEqual({ ...CARD, from: 0, x: 200, y: 0 });
    expect(drag.over()).toBe(1);
    release();

    expect(drops).toEqual([["a.md", 1]]);
    expect(clicks).toBe(0);
    expect(drag.dragged()).toBeNull();
    vi.advanceTimersByTime(1);
    title().click();
    expect(clicks).toBe(1);
  });

  it("drops nothing on its own column or outside of the columns", () => {
    for (const over of [column(0), document.body, null]) {
      press();
      move(200, over);
      expect(drag.over()).toBeNull();
      release();
      vi.advanceTimersByTime(1);
    }
    expect(drops).toEqual([]);
    expect(clicks).toBe(0);
  });

  it("ends with Escape, and the release after it is no click", () => {
    press();
    move(200, column(1));
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    expect(drag.dragged()).toBeNull();
    release();
    expect(drops).toEqual([]);
    expect(clicks).toBe(0);
  });

  it("is a click below the threshold", () => {
    press();
    move(103, column(1));
    release();
    expect(drops).toEqual([]);
    expect(clicks).toBe(1);
  });

  it("does not start by touch, with another button or on the menu", () => {
    press({ pointerType: "touch" });
    move(200, column(1));
    press({ button: 2 });
    move(200, column(1));
    press({}, board.querySelector(".card-menu")!);
    move(200, column(1));
    expect(drag.dragged()).toBeNull();
  });

  it("scrolls the board while the pointer rests near an edge", () => {
    board.scrollLeft = 100;
    press();
    move(200, column(1));
    vi.advanceTimersByTime(50);
    expect(board.scrollLeft).toBe(100);
    move(390, column(1));
    vi.advanceTimersByTime(50);
    const right = board.scrollLeft;
    expect(right).toBeGreaterThan(100);
    move(10, column(1));
    vi.advanceTimersByTime(50);
    expect(board.scrollLeft).toBeLessThan(right);

    release();
    const end = board.scrollLeft;
    vi.advanceTimersByTime(50);
    expect(board.scrollLeft).toBe(end);
  });
});
