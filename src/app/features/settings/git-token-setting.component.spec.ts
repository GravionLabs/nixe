// @vitest-environment jsdom
import "@angular/compiler";
import { readFileSync } from "node:fs";
import { Input } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { beforeAll, describe, expect, it, vi } from "vitest";

import type { GitTokenSetting } from "../../core/settings/setting-rows";
import { GitTokenSettingComponent } from "./git-token-setting.component";

// The specs compile with JIT, which does not register signal inputs: declare the one of the
// component, as the compiler of the app does.
Input({ isSignal: true, required: true } as Input)(GitTokenSettingComponent.prototype, "item");

beforeAll(() => TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting()));

function render(
  opts: {
    stored?: boolean;
    prompt?: "required" | "failed" | null;
    gh?: { notice?: string; error?: string; busy?: boolean };
  } = {},
) {
  const save = vi.fn().mockResolvedValue(undefined);
  const remove = vi.fn().mockResolvedValue(undefined);
  const cancelPrompt = vi.fn();
  const item: GitTokenSetting = {
    id: "git-token",
    stored: () => opts.stored ?? false,
    prompt: () => opts.prompt ?? null,
    save,
    remove,
    cancelPrompt,
    gh: opts.gh && {
      available: () => true,
      code: () => null,
      busy: () => opts.gh!.busy ?? false,
      error: () => opts.gh!.error ?? "",
      notice: () => opts.gh!.notice ?? "",
      hosts: () => ["github.com"],
      signIn: vi.fn().mockResolvedValue(undefined),
      cancel: vi.fn().mockResolvedValue(undefined),
    },
  };
  TestBed.resetTestingModule();
  TestBed.overrideComponent(GitTokenSettingComponent, { set: { styleUrl: undefined } });
  const fixture = TestBed.createComponent(GitTokenSettingComponent);
  fixture.componentRef.setInput("item", item);
  fixture.detectChanges();
  return { item, fixture, el: fixture.nativeElement as HTMLElement, save, remove, cancelPrompt };
}

const button = (el: HTMLElement, text: string) =>
  [...el.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === text);

describe("GitTokenSettingComponent entry", () => {
  it("offers to save a token when none is stored", () => {
    const { el } = render();
    expect(el.textContent).toContain("No token stored");
    expect(button(el, "Save token")).toBeTruthy();
    expect(button(el, "Delete token")).toBeUndefined();
  });

  it("replaces and deletes a stored token without showing it", async () => {
    const { el, save, remove, fixture } = render({ stored: true });
    expect(el.textContent).toContain("Token stored in the system keychain");
    expect(el.querySelector("input[type=password]")).toBeNull();
    button(el, "Replace")!.click();
    fixture.detectChanges();
    const input = el.querySelector<HTMLInputElement>("input[type=password]")!;
    input.value = "ghp_secret";
    button(el, "Replace token")!.click();
    await fixture.whenStable();
    expect(save).toHaveBeenCalledWith("ghp_secret");
    expect(input.value).toBe("");
    fixture.detectChanges();
    expect(el.querySelector("input[type=password]")).toBeNull();
    button(el, "Delete token")!.click();
    expect(remove).toHaveBeenCalled();
  });

  it("reports a failed delete next to the field", async () => {
    const { el, remove, fixture } = render({ stored: true });
    remove.mockRejectedValue("keychain locked");
    button(el, "Delete token")!.click();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(el.querySelector("[role=alert]")!.textContent).toContain("keychain locked");
  });

  it("shows the token prompt of a running sync and lets it be cancelled", () => {
    const { el, cancelPrompt } = render({ prompt: "failed" });
    expect(el.querySelector("[role=alert]")!.textContent).toContain("rejected the token");
    button(el, "Cancel")!.click();
    expect(cancelPrompt).toHaveBeenCalled();
    expect(render({ prompt: "required" }).el.textContent).toContain(
      "Enter a personal access token",
    );
  });

  it("reports a failed save next to the field", async () => {
    const { el, save, fixture } = render();
    save.mockRejectedValue("keychain locked");
    button(el, "Save token")!.click();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(el.textContent).toContain("keychain locked");
  });
});

describe("GitTokenSettingComponent layout", () => {
  it("puts the state first, the sign-in button next and the token field last behind a fallback", () => {
    const { el, fixture } = render({ gh: {} });
    const text = el.querySelector(".token")!.textContent!;
    expect(text.indexOf("No token stored")).toBeLessThan(text.indexOf("Sign in with GitHub (gh)"));
    // The sign-in is the primary action: filled, not text or outlined.
    expect(
      button(el, "Sign in with GitHub (gh)")!.matches(".hx-button-text, .hx-button-outlined"),
    ).toBe(false);
    expect(el.querySelector("input[type=password]")).toBeNull();
    button(el, "Use a personal access token instead")!.click();
    fixture.detectChanges();
    expect(el.querySelector(".token-manual input[type=password]")).toBeTruthy();
    expect(button(el, "Use a personal access token instead")).toBeUndefined();
  });

  it("signs in to a host and cancels a running sign-in", () => {
    const idle = render({ gh: {} });
    button(idle.el, "Sign in with GitHub (gh)")!.click();
    expect(idle.item.gh!.signIn).toHaveBeenCalledWith("github.com");
    const busy = render({ gh: { busy: true } });
    expect(button(busy.el, "Sign in with GitHub (gh)")!.disabled).toBe(true);
    button(busy.el, "Cancel")!.click();
    expect(busy.item.gh!.cancel).toHaveBeenCalled();
  });

  it("keeps every part of the setting inside one column", () => {
    const css = readFileSync("src/app/features/settings/git-token-setting.component.css", "utf8");
    expect(css).toMatch(/\.token \{[^}]*max-width: var\(--settings-control-width\)/);
    expect(css).toMatch(/\.token > \* \{[^}]*max-width: 100%/);
    expect(css).toMatch(/\.token-manual > \.grow \{[^}]*min-width: 0/);
  });
});

describe("GitTokenSettingComponent gh sign-in result", () => {
  it("shows the notice of a finished sign-in", () => {
    const { el } = render({ stored: true, gh: { notice: "Signed in with the GitHub CLI: done." } });
    expect(el.querySelector("[role=status]")!.textContent).toContain(
      "Signed in with the GitHub CLI",
    );
    expect(el.querySelector("[role=alert]")).toBeNull();
  });

  it("shows the error of a failed sign-in and no notice", () => {
    const { el } = render({ gh: { error: "The GitHub CLI (gh) is not installed." } });
    expect(el.querySelector("[role=alert]")!.textContent).toContain("not installed");
    expect(el.querySelector("[role=status]")).toBeNull();
  });

  it("shows the busy notice while the sign-in runs", () => {
    expect(render({ gh: { busy: true } }).el.textContent).toContain("Waiting for the GitHub CLI");
  });

  it("words a rejected command error instead of printing an object", async () => {
    const { el, save, remove, fixture } = render({ stored: true });
    const error = { code: "unknown", params: {}, detail: "keychain locked" };
    remove.mockRejectedValue(error);
    button(el, "Delete token")!.click();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(el.querySelector("[role=alert]")!.textContent).toContain("keychain locked");
    expect(el.querySelector("[role=alert]")!.textContent).not.toContain("[object Object]");
    save.mockRejectedValue(error);
    button(el, "Replace")!.click();
    fixture.detectChanges();
    button(el, "Replace token")!.click();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(el.textContent).toContain("keychain locked");
    expect(el.textContent).not.toContain("[object Object]");
  });
});
