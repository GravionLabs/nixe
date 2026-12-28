// @vitest-environment jsdom
import "@angular/compiler";
import { readFileSync } from "node:fs";
import { TestBed } from "@angular/core/testing";
import { By } from "@angular/platform-browser";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { HxTooltip } from "@gravionlabs/helix-ui";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { CommandRegistry } from "../../core/commands/command-registry";
import { ShortcutService } from "../../core/commands/shortcut.service";
import type { FormatAction } from "../../core/editor/format-core";
import { FormatToolboxComponent, TOOLBOX_BUTTONS } from "./format-toolbox.component";

const TITLES: Record<string, string> = {
  "format-bold": "Bold",
  "format-italic": "Italic",
  heading: "Heading",
  "format-bullet-list": "Bullet list",
  "format-task": "Task",
  "format-quote": "Quote",
  "insert-callout": "Insert callout",
  "insert-link": "Insert link",
  "insert-wikilink": "Insert wikilink",
  "insert-attachment": "Insert attachment…",
  "insert-table": "Insert table",
  "insert-code-block": "Insert code block",
  "insert-template": "Insert template",
};

function render(active: FormatAction[] = []) {
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({
    providers: [
      {
        provide: ShortcutService,
        useValue: {
          keys: (id: string) => (id === "format-bold" ? ["Ctrl", "B"] : []),
          aria: (id: string) => (id === "format-bold" ? "Control+B" : null),
        },
      },
    ],
  });
  TestBed.overrideComponent(FormatToolboxComponent, {
    set: {
      templateUrl: undefined,
      styleUrl: undefined,
      template: readFileSync("src/app/features/editor/format-toolbox.component.html", "utf8"),
    },
  });
  const registry = TestBed.inject(CommandRegistry);
  const levels = [1, 2, 3, 4, 5, 6].map((n) => [`format-heading-${n}`, `Heading ${n}`]);
  for (const [id, title] of [
    ...Object.entries(TITLES),
    ...levels,
    ["format-heading-none", "Remove heading"],
  ]) {
    if (id !== "heading")
      registry.register({ id, title, group: "Edit", icon: "M4 4h16", run: () => undefined });
  }
  const execute = vi.spyOn(registry, "execute").mockReturnValue(true);
  const fixture = TestBed.createComponent(FormatToolboxComponent);
  const leave = vi.fn();
  fixture.componentInstance.leave.subscribe(leave);
  fixture.componentRef.setInput("active", new Set(active));
  document.body.append(fixture.nativeElement as HTMLElement);
  fixture.detectChanges();
  const el = fixture.nativeElement as HTMLElement;
  const buttons = () => [...el.querySelectorAll("button")];
  const button = (name: string) =>
    buttons().find((b) => b.getAttribute("aria-label") === name) as HTMLButtonElement;
  const key = (target: Element, name: string) => {
    const event = new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true });
    target.dispatchEvent(event);
    fixture.detectChanges();
    return event;
  };
  return { fixture, el, buttons, button, key, execute, leave };
}

beforeAll(() => TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting()));
afterEach(() => document.body.replaceChildren());

describe("FormatToolboxComponent", () => {
  it("is a named toolbar with the buttons in their order", () => {
    const { el, buttons } = render();
    expect(el.getAttribute("role")).toBe("toolbar");
    expect(el.getAttribute("aria-label")).toBe("Formatting");
    expect(buttons().map((b) => b.getAttribute("aria-label"))).toEqual(
      TOOLBOX_BUTTONS.map((id) => TITLES[id]),
    );
    // The bar is the Helix toolbar, and every button is in its center area.
    expect(el.querySelectorAll("hx-toolbar > .hx-toolbar-center > button")).toHaveLength(
      TOOLBOX_BUTTONS.length,
    );
  });

  it("names the title and the shortcut of each command in its tooltip", () => {
    const { fixture, button } = render();
    const tooltips = fixture.debugElement.queryAll(By.directive(HxTooltip));
    expect(tooltips).toHaveLength(TOOLBOX_BUTTONS.length);
    const bold = tooltips[0]!.injector.get(HxTooltip);
    expect(bold.text()).toBe("Bold");
    expect(bold.shortcut()).toEqual(["Ctrl", "B"]);
    expect(button("Bold").getAttribute("aria-keyshortcuts")).toBe("Control+B");
  });

  it("shows the formats of the selection as pressed and follows them", () => {
    const { fixture, button } = render(["bold", "heading-2"]);
    expect(button("Bold").getAttribute("aria-pressed")).toBe("true");
    expect(button("Heading").getAttribute("aria-pressed")).toBe("true");
    for (const name of ["Italic", "Bullet list", "Task", "Quote"])
      expect(button(name).getAttribute("aria-pressed")).toBe("false");
    expect(button("Insert link").hasAttribute("aria-pressed")).toBe(false);
    fixture.componentRef.setInput("active", new Set(["quote"]));
    fixture.detectChanges();
    expect(button("Bold").getAttribute("aria-pressed")).toBe("false");
    expect(button("Heading").getAttribute("aria-pressed")).toBe("false");
    expect(button("Quote").getAttribute("aria-pressed")).toBe("true");
  });

  it("runs the command of a button and keeps the focus where it is", () => {
    const { button, execute } = render();
    const down = new MouseEvent("mousedown", { bubbles: true, cancelable: true });
    button("Insert table").dispatchEvent(down);
    expect(down.defaultPrevented).toBe(true);
    button("Insert table").click();
    button("Insert template").click();
    expect(execute.mock.calls).toEqual([["insert-table"], ["insert-template"]]);
  });

  it("disables the inserts of whole lines with several selections", () => {
    const { fixture, button } = render();
    fixture.componentRef.setInput("multipleSelections", true);
    fixture.detectChanges();
    for (const name of ["Insert callout", "Insert table", "Insert code block"])
      expect(button(name).getAttribute("aria-disabled")).toBe("true");
    for (const name of ["Bold", "Insert link", "Insert wikilink", "Insert template"])
      expect(button(name).hasAttribute("aria-disabled")).toBe(false);
  });

  it("offers the heading levels and normal text in a menu", async () => {
    const { fixture, button, execute } = render(["heading-3"]);
    button("Heading").click();
    fixture.detectChanges();
    await fixture.whenStable();
    expect(button("Heading").getAttribute("aria-expanded")).toBe("true");
    const items = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')];
    expect(items.map((i) => i.textContent?.trim())).toEqual([
      "Heading 1",
      "Heading 2",
      "Heading 3",
      "Heading 4",
      "Heading 5",
      "Heading 6",
      "Normal text",
    ]);
    expect(items[2]!.getAttribute("aria-current")).toBe("true");
    items[6]!.click();
    await Promise.resolve();
    expect(execute).toHaveBeenCalledWith("format-heading-none");
  });

  it("has one tab stop and moves with the arrow keys, Home and End", () => {
    const { buttons, key } = render();
    const stops = () => buttons().map((b) => b.tabIndex);
    const one = (at: number) => buttons().map((_, i) => (i === at ? 0 : -1));
    const last = TOOLBOX_BUTTONS.length - 1;
    expect(stops()).toEqual(one(0));
    buttons()[0]!.focus();
    key(buttons()[0]!, "ArrowRight");
    expect(document.activeElement).toBe(buttons()[1]);
    expect(stops()).toEqual(one(1));
    key(buttons()[1]!, "ArrowLeft");
    key(buttons()[0]!, "ArrowLeft");
    expect(document.activeElement).toBe(buttons()[last]);
    key(buttons()[last]!, "Home");
    expect(document.activeElement).toBe(buttons()[0]);
    key(buttons()[0]!, "End");
    expect(stops()).toEqual(one(last));
  });

  it("returns to the editor with Escape", () => {
    const { buttons, key, leave } = render();
    expect(key(buttons()[0]!, "Escape").defaultPrevented).toBe(true);
    expect(leave).toHaveBeenCalledTimes(1);
  });
});
