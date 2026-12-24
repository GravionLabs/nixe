// @vitest-environment jsdom
import "@angular/compiler";
import { signal } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";

import { TerminalService, type TerminalTab } from "../../core/terminal/terminal.service";
import { TerminalTabsComponent } from "./terminal-tabs.component";

describe("TerminalTabsComponent (#1868)", () => {
  const tabs = signal<TerminalTab[]>([]);
  const activeKey = signal<number | null>(null);
  const service = {
    tabs,
    activeKey,
    selectTab: (key: number) => activeKey.set(key),
    closeTab: (key: number) => {
      const index = tabs().findIndex((t) => t.key === key);
      const rest = tabs().filter((t) => t.key !== key);
      tabs.set(rest);
      if (activeKey() === key) activeKey.set(rest[Math.min(index, rest.length - 1)]?.key ?? null);
    },
  };

  beforeAll(() => TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting()));

  beforeEach(() => {
    tabs.set([1, 2, 3].map((key) => ({ key, title: `Terminal ${key}` }) as TerminalTab));
    activeKey.set(3);
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [{ provide: TerminalService, useValue: service }],
    });
    TestBed.overrideComponent(TerminalTabsComponent, {
      set: { styleUrl: undefined, styles: [] },
    });
  });

  async function render() {
    const fixture = TestBed.createComponent(TerminalTabsComponent);
    const moved: number[] = [];
    const picked: number[] = [];
    fixture.componentInstance.moved.subscribe((key) => moved.push(key));
    fixture.componentInstance.picked.subscribe((key) => picked.push(key));
    const settle = async () => {
      fixture.detectChanges();
      await fixture.whenStable();
    };
    await settle();
    const el: HTMLElement = fixture.nativeElement;
    const all = (selector: string) => Array.from(el.querySelectorAll<HTMLButtonElement>(selector));
    const buttons = () => all('[role="tab"]');
    const closes = () => all("button.tab-close");
    const press = async (key: string, init: KeyboardEventInit = {}) => {
      const event = new KeyboardEvent("keydown", { key, cancelable: true, ...init });
      (document.activeElement as HTMLElement).dispatchEvent(event);
      await settle();
      return event;
    };
    return { el, buttons, closes, press, settle, moved, picked };
  }

  it("has only tabs in the tab list, which name their panel", async () => {
    const { el, buttons } = await render();
    const tablist = el.querySelector('[role="tablist"]')!;
    expect(tablist.querySelectorAll("button:not([role=tab])")).toHaveLength(0);
    expect(buttons().map((t) => t.getAttribute("aria-controls"))).toEqual(
      [1, 2, 3].map((key) => `terminal-panel-${key}`),
    );
    expect(buttons().map((t) => t.getAttribute("aria-selected"))).toEqual([
      "false",
      "false",
      "true",
    ]);
  });

  it("has one tab stop, and the × of that tab", async () => {
    const { buttons, closes } = await render();
    expect(buttons().map((t) => t.tabIndex)).toEqual([-1, -1, 0]);
    expect(closes().map((b) => b.tabIndex)).toEqual([-1, -1, 0]);
  });

  it("moves with the arrows, Home and End and keeps the focus on the tab", async () => {
    const { buttons, press, moved, picked } = await render();
    buttons()[2].focus();
    for (const [key, index] of [
      ["ArrowRight", 0],
      ["ArrowLeft", 2],
      ["Home", 0],
      ["End", 2],
      ["ArrowLeft", 1],
    ] as const) {
      expect((await press(key)).defaultPrevented).toBe(true);
      expect(document.activeElement).toBe(buttons()[index]);
      expect(activeKey()).toBe(index + 1);
      expect(buttons()[index].tabIndex).toBe(0);
    }
    expect(moved).toEqual([1, 3, 1, 3, 2]);
    expect(picked).toEqual([]);
    expect((await press("a")).defaultPrevented).toBe(false);
    await press("ArrowRight", { altKey: true });
    expect(activeKey()).toBe(2);
  });

  it("reports a click of a tab, also of the shown one", async () => {
    const { buttons, settle, moved, picked } = await render();
    buttons()[2].click();
    buttons()[0].click();
    await settle();
    expect(picked).toEqual([3, 1]);
    expect(activeKey()).toBe(1);
    expect(moved).toEqual([]);
  });

  it("closes a tab with Delete and focuses the next, else the previous one", async () => {
    const { buttons, press, moved } = await render();
    buttons()[2].focus();
    await press("Home");
    await press("Delete");
    expect(tabs().map((t) => t.key)).toEqual([2, 3]);
    expect(document.activeElement).toBe(buttons()[0]);
    await press("End");
    await press("Delete");
    expect(tabs().map((t) => t.key)).toEqual([2]);
    expect(document.activeElement).toBe(buttons()[0]);
    // Also for a next tab the service made active: the panel must not focus its terminal.
    expect(moved).toEqual([1, 2, 3, 2]);
  });

  it("closes by the keyboard on a × and focuses the next tab", async () => {
    const { buttons, closes, settle } = await render();
    closes()[0].focus();
    closes()[0].click(); // `detail` 0, as Enter and Space
    await settle();
    expect(activeKey()).toBe(2);
    expect(document.activeElement).toBe(buttons()[0]);
  });

  it("leaves the focus alone on a pointer click of a ×", async () => {
    const { closes, settle, moved } = await render();
    closes()[2].dispatchEvent(new MouseEvent("click", { detail: 1 }));
    await settle();
    expect(activeKey()).toBe(2);
    expect(document.activeElement).toBe(document.body);
    expect(moved).toEqual([]);
  });
});
