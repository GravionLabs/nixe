// @vitest-environment jsdom
import "@angular/compiler";
import { createEnvironmentInjector, EnvironmentInjector } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { HX_UPDATE_BACKEND, HxUpdateService, noopUpdateBackend } from "@gravionlabs/helix-app";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { appConfig } from "./app.config";

/** The providers of the app; the app initializers do not run in a plain environment injector. */
function appInjector(): EnvironmentInjector {
  return createEnvironmentInjector(
    [...appConfig.providers, HxUpdateService],
    TestBed.inject(EnvironmentInjector),
  );
}

// Without `provideTauriUpdater()` no update is ever found and no error is shown (#1194).
describe("the update backend of the app", () => {
  beforeAll(() => {
    TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting());
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("calls the helix plugin inside Tauri, and only when a check is asked for", async () => {
    const invoke = vi.fn(async () => ({ version: "1.3.0", notes: null, date: null }));
    // helix-tauri loads the real `@tauri-apps/api`, which calls this.
    vi.stubGlobal("__TAURI_INTERNALS__", { invoke });
    const injector = appInjector();
    expect(injector.get(HX_UPDATE_BACKEND)).not.toBe(noopUpdateBackend);

    const updater = injector.get(HxUpdateService);
    expect(invoke).not.toHaveBeenCalled();
    await updater.check({ manual: true });
    expect(invoke).toHaveBeenCalledWith("plugin:helix|update_check", {}, undefined);
    expect(updater.state()).toMatchObject({ status: "available", update: { version: "1.3.0" } });
  });

  it("does nothing outside Tauri (the demo build)", () => {
    expect(appInjector().get(HX_UPDATE_BACKEND)).toBe(noopUpdateBackend);
  });
});
