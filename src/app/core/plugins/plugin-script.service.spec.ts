// @vitest-environment jsdom
import { TestBed } from "@angular/core/testing";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({
  convertFileSrc: (path: string, protocol: string) =>
    `${protocol}://localhost/${encodeURIComponent(path)}`,
}));

import { PLUGIN_CODE_HANDOVER, type PluginCode } from "./plugin-code";
import { PLUGIN_CODE_LOADER, PluginScriptService } from "./plugin-script.service";

/** jsdom loads no scripts: the specs play what the webview does with the core's answer. */
describe("PluginScriptService", () => {
  let service: PluginScriptService;
  const handover = (id: unknown, code: unknown) =>
    (window as unknown as Record<string, (id: unknown, code: unknown) => void>)[
      PLUGIN_CODE_HANDOVER
    ](id, code);
  const script = () => document.head.querySelector<HTMLScriptElement>("script");
  const code: PluginCode = () => {};

  beforeAll(() => {
    TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting());
  });

  beforeEach(() => {
    TestBed.resetTestingModule();
    for (const s of document.head.querySelectorAll("script")) s.remove();
    service = TestBed.inject(PluginScriptService);
  });

  it("is the loader of the host in the app", () => {
    expect(TestBed.inject(PLUGIN_CODE_LOADER)).toBe(service);
  });

  it("loads the code with a cross-origin script from the plugin protocol", async () => {
    const loading = service.load("demo");
    const element = script()!;
    expect(element.getAttribute("src")).toBe("nixe-plugin://localhost/demo");
    expect(element.getAttribute("crossorigin")).toBe("anonymous");
    handover("demo", code);
    element.dispatchEvent(new Event("load"));
    await expect(loading).resolves.toBe(code);
    expect(script()).toBeNull();
  });

  it("rejects with the error of a main.js that does not parse", async () => {
    const loading = service.load("demo");
    const element = script()!;
    const syntax = new SyntaxError("Unexpected end of input");
    window.dispatchEvent(new ErrorEvent("error", { filename: element.src, error: syntax }));
    element.dispatchEvent(new Event("load"));
    await expect(loading).rejects.toBe(syntax);
    expect(script()).toBeNull();
  });

  it("ignores the errors of other scripts and the code of other plugins", async () => {
    const loading = service.load("demo");
    const element = script()!;
    window.dispatchEvent(
      new ErrorEvent("error", { filename: "tauri://localhost/main.js", error: new Error("x") }),
    );
    handover("other", code);
    handover("demo", "not a function");
    element.dispatchEvent(new Event("load"));
    await expect(loading).rejects.toThrow('The main.js of the plugin "demo" handed over no code');
  });

  it("rejects when the core refuses the code", async () => {
    const loading = service.load("demo");
    script()!.dispatchEvent(new Event("error"));
    await expect(loading).rejects.toThrow('The code of the plugin "demo" could not be loaded');
    expect(script()).toBeNull();
  });

  it("refuses a second load of a plugin whose code is loading, and allows it after", async () => {
    const first = service.load("demo");
    await expect(service.load("demo")).rejects.toThrow("already loading");
    handover("demo", code);
    script()!.dispatchEvent(new Event("load"));
    await first;
    const second = service.load("demo");
    handover("demo", code);
    script()!.dispatchEvent(new Event("load"));
    await expect(second).resolves.toBe(code);
  });
});
