// @vitest-environment jsdom
import "@angular/compiler";
import { ApplicationRef } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { getHxPlatform } from "@gravionlabs/helix-app";
import { providePlatform } from "@gravionlabs/helix-tauri";
import { beforeAll, describe, expect, it } from "vitest";

import { detectAppOs } from "./app-os";

const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15";
/** The WKWebView of an iPad and Safari of a Mac send the same user agent. */
const MAC = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15";

describe("detectAppOs", () => {
  beforeAll(() => {
    TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting());
  });

  it.each([
    ["iPhone", IPHONE, 5, "ios"],
    ["iPad", MAC, 5, "ios"],
    ["Mac", MAC, 0, "macos"],
    ["Mac with one touch point", MAC, 1, "macos"],
    ["Windows", "Mozilla/5.0 (Windows NT 10.0; Win64; x64)", 0, "windows"],
    ["Windows with a touch screen", "Mozilla/5.0 (Windows NT 10.0; Win64; x64)", 10, "windows"],
    [
      "Android",
      "Mozilla/5.0 (Linux; Android 14; Pixel 8 Build/UD1A.230803.041; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/120.0.0.0 Mobile Safari/537.36",
      5,
      "android",
    ],
    ["Linux", "Mozilla/5.0 (X11; Linux x86_64)", 0, "linux"],
  ])("is right on the %s", (_name, userAgent, touchPoints, os) => {
    expect(detectAppOs(userAgent, touchPoints, true)).toBe(os);
  });

  it("stays web outside Tauri, also on an iPad", () => {
    expect(detectAppOs(MAC, 5, false)).toBe("web");
  });

  it("is what providePlatform() writes to data-platform", () => {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [providePlatform(detectAppOs(MAC, 5, true))],
    });
    // The environment initializer of the provider runs with the injector.
    TestBed.inject(ApplicationRef);
    expect(getHxPlatform()).toBe("ios");
    document.documentElement.removeAttribute("data-platform");
  });
});
