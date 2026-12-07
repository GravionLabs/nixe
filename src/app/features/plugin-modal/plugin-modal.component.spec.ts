// @vitest-environment jsdom
import "@angular/compiler";
import { TestBed } from "@angular/core/testing";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import type { PluginModalEntry } from "../../core/plugins/plugin-modals";
import { PluginModalComponent } from "./plugin-modal.component";

describe("PluginModalComponent", () => {
  const close = vi.fn();

  beforeAll(() => {
    TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting());
  });

  beforeEach(() => {
    close.mockReset();
    TestBed.resetTestingModule();
  });

  async function render(title: string) {
    const containerEl = document.createElement("div");
    containerEl.append(document.createElement("div"), document.createElement("div"));
    containerEl.firstElementChild!.textContent = title;
    const modal: PluginModalEntry = { containerEl, close };
    const fixture = TestBed.createComponent(PluginModalComponent);
    fixture.componentRef.setInput("modal", modal);
    fixture.detectChanges();
    await fixture.whenStable();
    return { fixture, containerEl, dialog: () => document.querySelector('[role="dialog"]')! };
  }

  it("shows the containerEl in a dialog named by the title of the plugin", async () => {
    const { fixture, containerEl, dialog } = await render("Done");
    expect(dialog().contains(containerEl)).toBe(true);
    expect(dialog().getAttribute("aria-label")).toBe("Done");
    fixture.destroy();
  });

  it.each(["button", "Escape"])("closes the modal with %s", async (how) => {
    const { fixture, dialog } = await render("");
    if (how === "button") dialog().querySelector<HTMLElement>('[aria-label="Close"]')!.click();
    else
      document.body.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", keyCode: 27, bubbles: true }),
      );
    await fixture.whenStable();
    expect(close).toHaveBeenCalled();
    fixture.destroy();
  });
});
