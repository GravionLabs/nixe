// @vitest-environment jsdom
import "@angular/compiler";
import { TestBed } from "@angular/core/testing";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { KeyboardService } from "./keyboard.service";

/** A visual viewport whose size the test sets, with the events of the real one. */
class FakeViewport extends EventTarget {
  height = 800;
  offsetTop = 0;

  set(height: number, offsetTop = 0, type: "resize" | "scroll" = "resize"): void {
    this.height = height;
    this.offsetTop = offsetTop;
    this.dispatchEvent(new Event(type));
  }
}

function setup(viewport: FakeViewport | undefined) {
  vi.stubGlobal("innerHeight", 800);
  vi.stubGlobal("visualViewport", viewport);
  TestBed.resetTestingModule();
  return TestBed.inject(KeyboardService);
}

describe("KeyboardService", () => {
  beforeAll(() => {
    TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting());
  });
  afterEach(() => {
    TestBed.resetTestingModule();
    vi.unstubAllGlobals();
  });

  it("is closed while the visual viewport fills the window", () => {
    const keyboard = setup(new FakeViewport());
    expect(keyboard.open()).toBe(false);
    expect(keyboard.inset()).toBe(0);
  });

  it("opens when the visual viewport shrinks by more than the threshold and closes again", () => {
    const viewport = new FakeViewport();
    const keyboard = setup(viewport);
    viewport.set(460);
    expect(keyboard.open()).toBe(true);
    expect(keyboard.inset()).toBe(340);
    viewport.set(800);
    expect(keyboard.open()).toBe(false);
    expect(keyboard.inset()).toBe(0);
  });

  it("stays closed for a change below the threshold, such as a hiding address bar", () => {
    const viewport = new FakeViewport();
    const keyboard = setup(viewport);
    viewport.set(720);
    expect(keyboard.open()).toBe(false);
    expect(keyboard.inset()).toBe(0);
  });

  it("takes the scroll of the visual viewport off the inset", () => {
    const viewport = new FakeViewport();
    const keyboard = setup(viewport);
    viewport.set(460, 120, "scroll");
    expect(keyboard.open()).toBe(true);
    expect(keyboard.inset()).toBe(220);
  });

  it("reads a keyboard that is already open when it starts", () => {
    const viewport = new FakeViewport();
    viewport.height = 500;
    expect(setup(viewport).open()).toBe(true);
  });

  it("stops listening when it is destroyed", () => {
    const viewport = new FakeViewport();
    const keyboard = setup(viewport);
    TestBed.resetTestingModule();
    viewport.set(460);
    expect(keyboard.open()).toBe(false);
  });

  it("is never open without a visual viewport", () => {
    const keyboard = setup(undefined);
    expect(keyboard.open()).toBe(false);
    expect(keyboard.inset()).toBe(0);
  });

  describe("on Android, where the keyboard resizes the window", () => {
    const android = "Mozilla/5.0 (Linux; Android 16; wv) AppleWebKit/537.36 Mobile Safari/537.36";

    /** The window and the visual viewport change their height together. */
    function resize(viewport: FakeViewport, height: number): void {
      vi.stubGlobal("innerHeight", height);
      viewport.set(height);
    }

    function start(userAgent = android) {
      vi.stubGlobal("navigator", { userAgent, maxTouchPoints: 5 });
      vi.stubGlobal("innerWidth", 400);
      const viewport = new FakeViewport();
      return { viewport, keyboard: setup(viewport) };
    }

    function focus(tag: "textarea" | "button" | "div"): void {
      const element = document.createElement(tag);
      if (tag === "div") {
        element.setAttribute("contenteditable", "true");
        element.tabIndex = 0;
      }
      document.body.append(element);
      element.focus();
    }

    afterEach(() => document.body.replaceChildren());

    it.each(["textarea", "div"] as const)("opens for a focused %s and closes again", (tag) => {
      const { viewport, keyboard } = start();
      focus(tag);
      resize(viewport, 460);
      expect(keyboard.open()).toBe(true);
      expect(keyboard.inset()).toBe(0);
      resize(viewport, 800);
      expect(keyboard.open()).toBe(false);
    });

    it("stays closed for a lower window without a focused text field, as in a split screen", () => {
      const { viewport, keyboard } = start();
      focus("button");
      resize(viewport, 460);
      expect(keyboard.open()).toBe(false);
    });

    it("stays closed for a change below the threshold", () => {
      const { viewport, keyboard } = start();
      focus("textarea");
      resize(viewport, 720);
      expect(keyboard.open()).toBe(false);
    });

    it("stays closed after a rotation, which changes the width", () => {
      const { viewport, keyboard } = start();
      focus("textarea");
      vi.stubGlobal("innerWidth", 800);
      resize(viewport, 400);
      expect(keyboard.open()).toBe(false);
    });

    it("does not read a lower window as the keyboard on other platforms", () => {
      const { viewport, keyboard } = start("Mozilla/5.0 (X11; Linux x86_64)");
      focus("textarea");
      resize(viewport, 460);
      expect(keyboard.open()).toBe(false);
    });
  });
});
