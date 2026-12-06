// @vitest-environment jsdom
import "@angular/compiler";
import { TestBed } from "@angular/core/testing";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { PluginViewRegistry } from "../../core/plugins/plugin-views";
import { PluginViewComponent } from "./plugin-view.component";

describe("PluginViewComponent", () => {
  let views: PluginViewRegistry;
  const onClose = vi.fn();

  beforeAll(() => {
    TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting());
  });

  beforeEach(() => {
    onClose.mockReset();
    TestBed.resetTestingModule();
    TestBed.overrideComponent(PluginViewComponent, {
      set: { styleUrl: undefined, styles: [] },
    });
    views = TestBed.inject(PluginViewRegistry);
  });

  async function open(type: string) {
    const containerEl = document.createElement("div");
    containerEl.textContent = `content of ${type}`;
    views.register(
      type,
      () => ({
        containerEl,
        getViewType: () => type,
        getDisplayText: () => `The ${type}`,
        onOpen: () => {},
        onClose,
      }),
      () => {},
    );
    await views.createLeaf().setViewState({ type });
    return views.panel(`plugin-view:${type}`)!;
  }

  async function render(type: string) {
    const panel = await open(type);
    const fixture = TestBed.createComponent(PluginViewComponent);
    fixture.componentRef.setInput("panel", panel);
    await fixture.whenStable();
    fixture.detectChanges();
    return { fixture, panel, el: fixture.nativeElement as HTMLElement };
  }

  it("shows the title and the containerEl of the view", async () => {
    const { el, panel } = await render("a");
    expect(el.querySelector(".title")?.textContent).toBe("The a");
    expect(el.querySelector(".body")?.firstElementChild).toBe(panel.containerEl);
  });

  it("replaces the containerEl when another view is chosen", async () => {
    const { fixture, el } = await render("a");
    const other = await open("b");
    fixture.componentRef.setInput("panel", other);
    fixture.detectChanges();
    await fixture.whenStable();
    expect([...el.querySelector(".body")!.children]).toEqual([other.containerEl]);
  });

  it("keeps the view open while it is hidden", async () => {
    const { fixture, panel } = await render("a");
    fixture.destroy();
    expect(onClose).not.toHaveBeenCalled();
    expect(views.panels()).toEqual([panel]);
  });

  it("closes the view with its button", async () => {
    const { el, panel } = await render("a");
    el.querySelector<HTMLElement>("button.close")!.click();
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(views.panels()).toEqual([]);
    expect(el.contains(panel.containerEl)).toBe(false);
  });
});
