// @vitest-environment jsdom
import "@angular/compiler";
import "@angular/localize/init";
import { createEnvironmentInjector, EnvironmentInjector } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { HX_UPDATE_BACKEND, HxUpdateService } from "@gravionlabs/helix-app";
import { HxMessageService } from "@gravionlabs/helix-ui";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { OpenerFake } from "../../../testing/dialog-fake";
import { appConfig } from "../../app.config";
import { OpenerService } from "../dialog/opener.service";
import { AppActionsService } from "../shell/app-actions.service";
import { AndroidUpdateBackend } from "./android-update";
import { AndroidUpdateNotice } from "./android-update-notice";

const APK =
  "https://github.com/GravionLabs/nixe/releases/download/v1.3.0/Nixe_1.3.0_android_arm64.apk";
const ANDROID = "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Mobile Safari/537.36";

/** What the core answers to `android_release_check`: null when the running version is the latest. */
let answer: () => Promise<unknown>;
const invoke = vi.fn(async (command: string) =>
  command === "android_release_check" ? answer() : undefined,
);
const add = vi.fn();
const showToast = vi.fn();
const showError = vi.fn();
let opener: OpenerFake;

function start(): HxUpdateService {
  const injector = createEnvironmentInjector(
    [
      ...appConfig.providers,
      HxUpdateService,
      AndroidUpdateBackend,
      AndroidUpdateNotice,
      { provide: OpenerService, useValue: opener },
      { provide: HxMessageService, useValue: { add } },
      {
        provide: AppActionsService,
        useValue: { showToast, showError, run: (action: () => Promise<unknown>) => action() },
      },
    ],
    TestBed.inject(EnvironmentInjector),
  );
  injector.get(AndroidUpdateNotice);
  return injector.get(HxUpdateService);
}

const checks = () => invoke.mock.calls.filter(([command]) => command === "android_release_check");

// The APK is installed by hand: the app only tells that there is a newer one (#1627).
describe("the update check on Android", () => {
  beforeAll(() => {
    TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting());
  });

  beforeEach(() => {
    vi.clearAllMocks();
    opener = new OpenerFake();
    vi.stubGlobal("__TAURI_INTERNALS__", { invoke });
    vi.stubGlobal("isTauri", true);
    vi.spyOn(navigator, "userAgent", "get").mockReturnValue(ANDROID);
    answer = async () => null;
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    TestBed.resetTestingModule();
  });

  it("does not check without the user", async () => {
    const updater = start();
    TestBed.tick();
    await Promise.resolve();

    expect(checks()).toHaveLength(0);
    expect(updater.state()).toEqual({ status: "idle" });
    expect(add).not.toHaveBeenCalled();
    expect(showToast).not.toHaveBeenCalled();
  });

  it("shows a notice with a link to the APK for a newer release", async () => {
    answer = async () => ({ version: "1.3.0", url: APK });
    const updater = start();

    await updater.check({ manual: true });
    TestBed.tick();

    expect(checks()).toHaveLength(1);
    expect(add).toHaveBeenCalledOnce();
    const notice = add.mock.calls[0][0] as { summary: string; action: { run(): void } };
    expect(notice).toMatchObject({
      summary: "Nixe 1.3.0 is available",
      sticky: true,
      action: { label: "Download APK" },
    });
    expect(opener.urls).toEqual([]);
    notice.action.run();
    await vi.waitFor(() => expect(opener.urls).toEqual([APK]));
  });

  it("shows no update notice for the same version", async () => {
    const updater = start();

    await updater.check({ manual: true });
    TestBed.tick();

    expect(add).not.toHaveBeenCalled();
    expect(showToast).toHaveBeenCalledWith("Nixe is up to date");
  });

  it("shows why a check failed", async () => {
    answer = () =>
      Promise.reject({ code: "unknown", params: {}, detail: "the release has no APK" });
    const updater = start();

    await updater.check({ manual: true });
    TestBed.tick();

    expect(showError).toHaveBeenCalledWith("Check for updates failed: the release has no APK");
    expect(add).not.toHaveBeenCalled();
  });

  it("is the backend of the app on Android only", () => {
    const injector = createEnvironmentInjector(
      [...appConfig.providers, AndroidUpdateBackend],
      TestBed.inject(EnvironmentInjector),
    );
    expect(injector.get(HX_UPDATE_BACKEND)).toBeInstanceOf(AndroidUpdateBackend);
  });
});
