import { describe, expect, it } from "vitest";

import { detectPlatform } from "../appearance/appearance-core";
import { isMobileLayout, MOBILE_BREAKPOINT } from "./mobile-layout";

describe("isMobileLayout", () => {
  it("is the desktop layout on a wide desktop window", () => {
    expect(isMobileLayout(1280, "linux")).toBe(false);
    expect(isMobileLayout(MOBILE_BREAKPOINT, "macos")).toBe(false);
  });

  it("is the phone layout below the breakpoint on any platform", () => {
    expect(isMobileLayout(MOBILE_BREAKPOINT - 1, "windows")).toBe(true);
  });

  it("is the phone layout on iOS at every width", () => {
    expect(isMobileLayout(1024, "ios")).toBe(true);
    expect(isMobileLayout(390, "ios")).toBe(true);
    expect(isMobileLayout(1024, "android")).toBe(true);
  });

  it("is the phone layout on an iPad, which names a Mac", () => {
    const platform = detectPlatform("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)", 5);
    expect(isMobileLayout(1024, platform)).toBe(true);
  });
});
