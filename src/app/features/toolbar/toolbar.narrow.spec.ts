// @vitest-environment jsdom
import "@angular/compiler";
import { readFileSync } from "node:fs";
import { TestBed } from "@angular/core/testing";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn() }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn() }));

import { type ToolbarRenderOptions, renderToolbar } from "./toolbar.testing";

const TEMPLATE = readFileSync("src/app/features/toolbar/toolbar.component.html", "utf8");
const render = (opts: ToolbarRenderOptions) => renderToolbar(TEMPLATE, opts);

describe("ToolbarComponent narrow window (#1214)", () => {
  beforeAll(() => {
    TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting());
  });

  // jsdom has no layout: the bar has `barWidth`, back and forward 60, every end control 30, the rest 0.
  // The end holds modes, properties and "…" (90), so (barWidth - 150) / 30 command buttons fit.
  let barWidth = 0;
  let resize: () => void = () => undefined;
  /** The width of every end control. */
  let control = 30;
  const observed = new Set<Element>();

  beforeEach(() => {
    control = 30;
    observed.clear();
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(callback: () => void) {
          resize = callback;
        }
        observe(target: Element): void {
          observed.add(target);
        }
        unobserve(target: Element): void {
          observed.delete(target);
        }
        disconnect(): void {}
      },
    );
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (
      this: Element,
    ) {
      let width = 0;
      if (this.tagName === "HX-APP-TOOLBAR") width = barWidth;
      else if (this.classList.contains("hx-app-toolbar-start")) width = 60;
      else if (this.parentElement?.classList.contains("hx-app-toolbar-end")) width = control;
      else if (this.classList.contains("probe")) width = 0;
      return { width } as DOMRect;
    });
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  const labels = (el: HTMLElement) =>
    [...el.querySelectorAll("button.command")].map((b) => b.getAttribute("aria-label"));

  async function narrow(width: number, ids = ["new-note", "daily-note", "bookmark-note"]) {
    barWidth = 1000;
    const r = render({ path: "/n.md", editing: true, unavailable: ["daily-note"] });
    r.toolbarCommands.set(ids);
    document.body.appendChild(r.el);
    const to = async (next: number) => {
      barWidth = next;
      resize();
      r.fixture.detectChanges();
      await r.fixture.whenStable();
    };
    r.fixture.detectChanges();
    await r.fixture.whenStable();
    await to(width);
    return { ...r, to };
  }

  const all = ["New note", "Open today's daily note", "Bookmark the note (or remove it)"];

  it("drops the buttons from the end and brings them back at the same width", async () => {
    const r = await narrow(270);
    expect(labels(r.el)).toEqual(all);
    await r.to(269);
    expect(labels(r.el)).toEqual(all.slice(0, 2));
    await r.to(270);
    expect(labels(r.el)).toEqual(all);
    await r.to(180);
    expect(labels(r.el)).toEqual([]);
    for (const fixed of [".modes", "button.props", "button.more", ".crumbs"]) {
      expect(r.el.querySelector(fixed), fixed).not.toBeNull();
    }
    r.fixture.destroy();
    r.el.remove();
  });

  it("measures again when the controls grow and the bar keeps its size", async () => {
    const r = await narrow(270);
    for (const part of [".hx-app-toolbar-start", ".modes", "button.more", ".probe"]) {
      expect(observed.has(r.el.querySelector(part)!), part).toBe(true);
    }
    control = 40;
    await r.to(270);
    expect(labels(r.el)).toEqual(all.slice(0, 1));
    r.fixture.destroy();
    r.el.remove();
  });

  it("observes the measure of the note name that comes after a rename", async () => {
    const r = await narrow(270);
    const probe = r.el.querySelector(".probe")!;
    const settle = async () => {
      r.fixture.detectChanges();
      await r.fixture.whenStable();
    };
    r.el.querySelector<HTMLButtonElement>(".crumb.note")!.click();
    await settle();
    r.el
      .querySelector<HTMLInputElement>("input.rename")!
      .dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    await settle();
    expect(r.el.querySelector(".probe")).not.toBe(probe);
    expect(observed.has(r.el.querySelector(".probe")!)).toBe(true);
    expect(observed.has(probe)).toBe(false);
    r.fixture.destroy();
    r.el.remove();
  });

  it("lists the buttons that left first in the menu, in order, and runs them", async () => {
    const r = await narrow(210);
    r.el.querySelector<HTMLButtonElement>("button.more")!.click();
    r.fixture.detectChanges();
    await r.fixture.whenStable();
    const menu = document.querySelector<HTMLElement>('[role="menu"]')!;
    const entries = [
      ...menu.querySelectorAll<HTMLElement>('[role^="menuitem"], [role="separator"]'),
    ];
    expect(entries.slice(0, 3).map((e) => e.getAttribute("role"))).toEqual([
      "menuitem",
      "menuitem",
      "separator",
    ]);
    expect(entries.slice(0, 2).map((e) => e.textContent?.trim())).toEqual(all.slice(1));
    expect(entries[0].getAttribute("aria-disabled")).toBe("true");
    entries[1].click();
    expect(r.execute).toHaveBeenCalledWith("bookmark-note");
    r.fixture.destroy();
    r.el.remove();
  });

  it("hands the focus of a leaving button to the menu button, and no other focus", async () => {
    const r = await narrow(270);
    const button = (name: string) =>
      r.el.querySelector<HTMLButtonElement>(`button[aria-label="${name}"]`)!;
    button("New note").focus();
    await r.to(210);
    expect(document.activeElement).toBe(button("New note"));
    await r.to(270);
    button("Bookmark the note (or remove it)").focus();
    await r.to(210);
    expect(document.activeElement).toBe(button("More actions"));
    r.fixture.destroy();
    r.el.remove();
  });

  it("counts a separator with its button and never leaves one behind (#1553)", async () => {
    const r = await narrow(300, ["new-note", "|", "daily-note", "bookmark-note"]);
    const dividers = () => r.el.querySelectorAll("hx-divider.command").length;
    expect(labels(r.el)).toEqual(all);
    expect(dividers()).toBe(1);
    await r.to(299);
    expect(labels(r.el)).toEqual(all.slice(0, 2));
    expect(dividers()).toBe(1);
    await r.to(269);
    expect(labels(r.el)).toEqual(all.slice(0, 1));
    expect(dividers()).toBe(0);
    r.fixture.destroy();
    r.el.remove();
  });
});
