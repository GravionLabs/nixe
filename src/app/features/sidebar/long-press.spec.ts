// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { LONG_PRESS_MS, LongPress } from "./long-press";

function pointer(type: string, init: PointerEventInit = {}): PointerEvent {
  return new PointerEvent(type, {
    bubbles: true,
    cancelable: true,
    pointerType: "touch",
    isPrimary: true,
    ...init,
  });
}

describe("LongPress", () => {
  const fire = vi.fn();
  const clicked = vi.fn();
  const menu = vi.fn();
  let longPress: LongPress<string>;
  let row: HTMLElement;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.clearAllMocks();
    longPress = new LongPress<string>(fire);
    row = document.createElement("div");
    row.innerHTML = "<span></span><input />";
    row.addEventListener("pointerdown", (e) => longPress.press(e as PointerEvent, "a.md"));
    row.addEventListener("click", clicked);
    row.addEventListener("contextmenu", menu);
    document.body.append(row);
  });

  afterEach(() => {
    longPress.cancel();
    row.remove();
    vi.useRealTimers();
  });

  const down = (init?: PointerEventInit) => row.dispatchEvent(pointer("pointerdown", init));
  const click = () => row.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  const contextmenu = () => row.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true }));

  it("fires once after a finger rests, with the item and the row", () => {
    down();
    vi.advanceTimersByTime(LONG_PRESS_MS - 1);
    expect(fire).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(fire).toHaveBeenCalledExactlyOnceWith(expect.any(PointerEvent), "a.md", row);
  });

  it("swallows the click and the contextmenu of the same gesture, not those of the next", () => {
    down();
    vi.advanceTimersByTime(LONG_PRESS_MS);
    contextmenu();
    row.dispatchEvent(pointer("pointerup"));
    click();
    expect(clicked).not.toHaveBeenCalled();
    expect(menu).not.toHaveBeenCalled();

    down();
    row.dispatchEvent(pointer("pointerup"));
    click();
    expect(clicked).toHaveBeenCalledOnce();
  });

  it("stops swallowing shortly after the lift", () => {
    down();
    vi.advanceTimersByTime(LONG_PRESS_MS);
    row.dispatchEvent(pointer("pointerup"));
    vi.advanceTimersByTime(1000);
    click();
    expect(clicked).toHaveBeenCalledOnce();
  });

  it.each(["pointerup", "pointercancel"])("does not fire after an early %s", (type) => {
    down();
    row.dispatchEvent(pointer(type));
    vi.advanceTimersByTime(LONG_PRESS_MS);
    click();
    expect(fire).not.toHaveBeenCalled();
    expect(clicked).toHaveBeenCalledOnce();
  });

  it("does not fire when the finger moves, but does when it only trembles", () => {
    down({ clientX: 50, clientY: 50 });
    row.dispatchEvent(pointer("pointermove", { clientX: 50, clientY: 70 }));
    vi.advanceTimersByTime(LONG_PRESS_MS);
    expect(fire).not.toHaveBeenCalled();

    down({ clientX: 50, clientY: 50 });
    row.dispatchEvent(pointer("pointermove", { clientX: 54, clientY: 53 }));
    vi.advanceTimersByTime(LONG_PRESS_MS);
    expect(fire).toHaveBeenCalledOnce();
  });

  it("leaves the menu to a webview that sends contextmenu first (Android)", () => {
    down();
    contextmenu();
    vi.advanceTimersByTime(LONG_PRESS_MS);
    expect(menu).toHaveBeenCalledOnce();
    expect(fire).not.toHaveBeenCalled();
  });

  it("ignores a mouse, a second finger and the name field", () => {
    down({ pointerType: "mouse" });
    down({ isPrimary: false });
    row.querySelector("input")!.dispatchEvent(pointer("pointerdown"));
    vi.advanceTimersByTime(LONG_PRESS_MS);
    expect(fire).not.toHaveBeenCalled();
  });

  it("lets a mouse drag a row and a finger not", () => {
    longPress.pointer(pointer("pointerover"));
    expect(longPress.draggable()).toBe(false);
    longPress.pointer(pointer("pointerover", { pointerType: "mouse" }));
    expect(longPress.draggable()).toBe(true);
  });
});
