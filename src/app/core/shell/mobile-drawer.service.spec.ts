// @vitest-environment jsdom
import "@angular/compiler";
import { TestBed } from "@angular/core/testing";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { beforeAll, describe, expect, it } from "vitest";

import { DRAWER_EDGE, MobileDrawerService, swipeAction } from "./mobile-drawer.service";

describe("swipeAction", () => {
  it("opens on a swipe to the right from the left edge", () => {
    expect(swipeAction({ x: 5, y: 300 }, { x: 140, y: 310 }, false)).toBe("open");
  });

  it("does not open on a swipe that starts away from the edge", () => {
    expect(swipeAction({ x: DRAWER_EDGE + 40, y: 300 }, { x: 250, y: 300 }, false)).toBeNull();
  });

  it("closes on a swipe to the left while open", () => {
    expect(swipeAction({ x: 250, y: 300 }, { x: 100, y: 305 }, true)).toBe("close");
  });

  it("does not close on a swipe to the right, and does not open on one to the left", () => {
    expect(swipeAction({ x: 50, y: 300 }, { x: 200, y: 300 }, true)).toBeNull();
    expect(swipeAction({ x: 5, y: 300 }, { x: 0, y: 300 }, false)).toBeNull();
  });

  it("ignores a short move and a mostly vertical one", () => {
    expect(swipeAction({ x: 5, y: 300 }, { x: 30, y: 300 }, false)).toBeNull();
    expect(swipeAction({ x: 5, y: 100 }, { x: 100, y: 400 }, false)).toBeNull();
    expect(swipeAction({ x: 250, y: 100 }, { x: 150, y: 400 }, true)).toBeNull();
  });
});

describe("MobileDrawerService", () => {
  beforeAll(() => {
    TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting());
  });

  const service = () => {
    TestBed.resetTestingModule();
    return TestBed.inject(MobileDrawerService);
  };

  it("opens on the files and keeps the chosen section for the next time", () => {
    const s = service();
    s.open();
    expect(s.visible()).toBe(true);
    expect(s.section()).toBe("files");
    s.section.set("bookmarks");
    s.close();
    expect(s.visible()).toBe(false);
    s.open();
    expect(s.section()).toBe("bookmarks");
  });

  it("folds the list of vaults when it closes", () => {
    const s = service();
    s.open();
    s.vaultsOpen.set(true);
    s.close();
    expect(s.vaultsOpen()).toBe(false);
  });

  it("toggles", () => {
    const s = service();
    s.toggle();
    expect(s.visible()).toBe(true);
    s.toggle();
    expect(s.visible()).toBe(false);
  });
});
