// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";

import { closeTopDialog } from "./close-top-dialog";

/** An element of `className` at the end of the body that records the keys pressed on it. */
function overlay(className: string): string[] {
  const element = document.createElement("div");
  element.className = className;
  const keys: string[] = [];
  element.addEventListener("keydown", (event) => keys.push(event.key));
  document.body.append(element);
  return keys;
}

describe("closeTopDialog", () => {
  afterEach(() => document.body.replaceChildren());

  it("does nothing while no dialog is open: not for a drawer or the closed diagram zoom", () => {
    const drawer = overlay("hx-drawer-panel");
    const zoom = overlay("diagram-dialog-backdrop");
    expect(closeTopDialog()).toBe(false);
    expect([...drawer, ...zoom]).toEqual([]);
  });

  it("presses Escape on the topmost dialog only", () => {
    const below = overlay("hx-dialog-panel");
    const top = overlay("hx-confirm-panel");
    expect(closeTopDialog()).toBe(true);
    expect(top).toEqual(["Escape"]);
    expect(below).toEqual([]);
  });

  it("closes the open diagram zoom, which listens on the document", () => {
    overlay("diagram-dialog-backdrop open");
    const keys: string[] = [];
    const listen = (event: KeyboardEvent) => keys.push(event.key);
    document.addEventListener("keydown", listen);
    expect(closeTopDialog()).toBe(true);
    document.removeEventListener("keydown", listen);
    expect(keys).toEqual(["Escape"]);
  });
});
