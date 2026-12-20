// @vitest-environment jsdom
import "@angular/compiler";
import { TestBed } from "@angular/core/testing";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { LicensesService } from "../../core/settings/licenses.service";
import { LicensesDialogComponent } from "./licenses-dialog.component";

describe("LicensesDialogComponent", () => {
  const fetchText = vi.fn();

  beforeAll(() => {
    TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting());
  });

  beforeEach(() => {
    fetchText.mockReset();
    vi.stubGlobal("fetch", fetchText);
    TestBed.resetTestingModule();
  });

  afterEach(() => vi.unstubAllGlobals());

  async function render() {
    const licenses = TestBed.inject(LicensesService);
    licenses.visible.set(true);
    const fixture = TestBed.createComponent(LicensesDialogComponent);
    fixture.detectChanges();
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(document.querySelector('[role="dialog"]')!.textContent).not.toContain("Loading");
    });
    const dialog = () => document.querySelector('[role="dialog"]')!;
    return { fixture, licenses, dialog };
  }

  it("shows the bundled notices", async () => {
    fetchText.mockResolvedValue(new Response("Third-party notices\nfoo 1.0: MIT"));
    const { fixture, dialog } = await render();
    expect(fetchText).toHaveBeenCalledWith("third-party-notices.txt");
    expect(dialog().querySelector("pre")!.textContent).toContain("foo 1.0: MIT");
    fixture.destroy();
  });

  it.each([
    ["the file is not there", () => Promise.resolve(new Response("", { status: 404 }))],
    [
      "the server answers with the app page",
      () => Promise.resolve(new Response("<!doctype html>")),
    ],
    ["the request fails", () => Promise.reject(new Error("offline"))],
  ])("says that there are no notices when %s", async (_case, answer) => {
    fetchText.mockImplementation(answer);
    const { fixture, dialog } = await render();
    expect(dialog().querySelector("pre")).toBeNull();
    expect(dialog().textContent).toContain("This build has no notices.");
    fixture.destroy();
  });

  it("closes with the button", async () => {
    fetchText.mockResolvedValue(new Response("Third-party notices"));
    const { fixture, licenses, dialog } = await render();
    dialog().querySelector<HTMLElement>("button.close")!.click();
    expect(licenses.visible()).toBe(false);
    fixture.destroy();
  });
});
