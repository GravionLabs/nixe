// @vitest-environment jsdom
import "@angular/compiler";
import { TestBed } from "@angular/core/testing";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { beforeAll, describe, expect, it } from "vitest";

import { MAX_TOC_WIDTH, MIN_TOC_WIDTH } from "../../core/panel/panel-width";
import { PanelResizerComponent } from "./panel-resizer.component";

function render(width = 300, windowWidth = 2000) {
  TestBed.resetTestingModule();
  const fixture = TestBed.createComponent(PanelResizerComponent);
  fixture.componentRef.setInput("width", width);
  fixture.componentRef.setInput("windowWidth", windowWidth);
  fixture.componentRef.setInput("sidebarWidth", 260);
  const emitted: number[] = [];
  // The owner of the width gives every new one back, as the app does.
  fixture.componentInstance.widthChange.subscribe((w) => {
    emitted.push(w);
    fixture.componentRef.setInput("width", w);
  });
  fixture.detectChanges();
  return { el: separator(fixture.nativeElement), emitted };
}

const separator = (host: HTMLElement) => host.querySelector<HTMLElement>("hx-splitter")!;

function pointer(type: string, clientX: number): Event {
  const e = new Event(type, { bubbles: true, cancelable: true });
  Object.assign(e, { clientX, button: 0, pointerId: 1 });
  return e;
}

describe("PanelResizerComponent", () => {
  beforeAll(() => {
    TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting());
  });

  it("is a vertical Helix splitter with its grip", () => {
    const { el } = render();
    expect(el.getAttribute("role")).toBe("separator");
    expect(el.getAttribute("aria-orientation")).toBe("vertical");
    expect(el.getAttribute("aria-valuenow")).toBe("300");
    expect(el.tabIndex).toBe(0);
    expect(el.querySelector(".hx-splitter-grip")).not.toBeNull();
  });

  it("widens the panel when dragged to the left", () => {
    const { el, emitted } = render();
    el.dispatchEvent(pointer("pointerdown", 500));
    el.dispatchEvent(pointer("pointermove", 450));
    el.dispatchEvent(pointer("pointermove", 520));
    el.dispatchEvent(pointer("pointerup", 520));
    el.dispatchEvent(pointer("pointermove", 100));
    expect(emitted).toEqual([350, 280]);
  });

  it("resizes with the arrow keys", () => {
    const { el, emitted } = render();
    const key = new KeyboardEvent("keydown", { key: "ArrowLeft", cancelable: true });
    el.dispatchEvent(key);
    el.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight" }));
    el.dispatchEvent(new KeyboardEvent("keydown", { key: "x" }));
    expect(key.defaultPrevented).toBe(true);
    expect(emitted).toEqual([316, 300]);
  });

  it("stops at the minimum and the maximum of the panel", () => {
    const { el, emitted } = render();
    el.dispatchEvent(new KeyboardEvent("keydown", { key: "End" }));
    el.dispatchEvent(new KeyboardEvent("keydown", { key: "Home" }));
    el.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", shiftKey: true }));
    expect(emitted).toEqual([640, 180, 244]);
  });

  it("grows to the right as the edge of a panel left of it", () => {
    TestBed.resetTestingModule();
    const fixture = TestBed.createComponent(PanelResizerComponent);
    fixture.componentRef.setInput("side", "left");
    fixture.componentRef.setInput("label", "Resize table of contents");
    fixture.componentRef.setInput("width", 220);
    fixture.componentRef.setInput("windowWidth", 1000);
    const emitted: number[] = [];
    fixture.componentInstance.widthChange.subscribe((w) => {
      emitted.push(w);
      fixture.componentRef.setInput("width", w);
    });
    fixture.detectChanges();
    const host = fixture.nativeElement as HTMLElement;
    const el = separator(host);

    el.dispatchEvent(pointer("pointerdown", 220));
    el.dispatchEvent(pointer("pointermove", 270));
    el.dispatchEvent(pointer("pointerup", 270));
    el.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight" }));

    expect(emitted).toEqual([270, 286]);
    expect(el.getAttribute("aria-label")).toBe("Resize table of contents");
    expect(el.getAttribute("aria-valuemin")).toBe(String(MIN_TOC_WIDTH));
    expect(el.getAttribute("aria-valuemax")).toBe(String(MAX_TOC_WIDTH));
    expect(host.classList.contains("after")).toBe(true);
  });
});
