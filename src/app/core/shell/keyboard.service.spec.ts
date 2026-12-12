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
});
