// @vitest-environment jsdom
import "@angular/compiler";
import { ApplicationRef, ElementRef } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { FocusService } from "../../core/shell/focus.service";
import { panelFocus } from "./terminal-panel-focus";

describe("panelFocus", () => {
  const focusNote = vi.fn(async () => true);
  let panel: HTMLElement;
  let focus: ReturnType<typeof panelFocus>;

  /** A focusable field inside a new element of the body, as in an overlay. */
  function field(panelClass = ""): HTMLInputElement {
    const around = document.body.appendChild(document.createElement("div"));
    around.className = panelClass;
    return around.appendChild(document.createElement("input"));
  }
  const press = (target: Element) =>
    target.dispatchEvent(new Event("pointerdown", { bubbles: true }));
  const inPanel = () => panel.appendChild(document.createElement("textarea"));

  beforeAll(() => TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting()));

  beforeEach(() => {
    focusNote.mockClear();
    panel = document.body.appendChild(document.createElement("section"));
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        { provide: ElementRef, useValue: new ElementRef(panel) },
        { provide: FocusService, useValue: { focusNote } },
      ],
    });
    focus = TestBed.runInInjectionContext(panelFocus);
  });

  afterEach(() => document.body.replaceChildren());

  it("knows the focus in the panel and elsewhere", () => {
    inPanel().focus();
    expect(focus.inPanel()).toBe(true);
    field().focus();
    expect(focus.inPanel()).toBe(false);
  });

  it("counts the focus the panel had before the palette took it", () => {
    inPanel().focus();
    const search = field("hx-command-palette-panel");
    press(search);
    search.focus();
    expect(focus.inPanel()).toBe(true);
    search.parentElement!.remove(); // the palette closes before its command runs
    expect(focus.inPanel()).toBe(true);
  });

  it("does not count it after a click elsewhere", () => {
    const terminal = inPanel();
    terminal.focus();
    terminal.blur();
    press(document.body);
    expect(focus.inPanel()).toBe(false);
  });

  it("gives the focus back to the note", () => {
    focus.toNote();
    expect(focusNote).toHaveBeenCalledTimes(1);
  });

  it("focuses after the render, and only what is still wanted", () => {
    const wanted = { focus: vi.fn() };
    const dropped = { focus: vi.fn() };
    focus.afterRender(wanted, () => true);
    focus.afterRender(dropped, () => false);
    expect(wanted.focus).not.toHaveBeenCalled();
    TestBed.inject(ApplicationRef).tick();
    expect(wanted.focus).toHaveBeenCalledTimes(1);
    expect(dropped.focus).not.toHaveBeenCalled();
  });
});
