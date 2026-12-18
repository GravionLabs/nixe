// @vitest-environment jsdom
import "@angular/compiler";
import { Input, signal } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { HxMessageService } from "@gravionlabs/helix-ui";
import { beforeAll, describe, expect, it } from "vitest";

import type { Command } from "../../core/commands/command-registry";
import type { ToolbarSetting } from "../../core/settings/setting-rows";
import { ToolbarSettingComponent } from "./toolbar-setting.component";

// The specs compile with JIT, which does not register signal inputs: declare the one of the
// component, as the compiler of the app does.
Input({ isSignal: true, required: true } as Input)(ToolbarSettingComponent.prototype, "item");

beforeAll(() => TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting()));

const command = (id: string, title: string, icon?: string): Command => ({
  id,
  title,
  icon,
  group: "File",
  run: () => undefined,
});

const COMMANDS = [
  command("a", "Alpha", "M1 1h2"),
  command("b", "Beta", "M2 2h2"),
  command("c", "Gamma", "M3 3h2"),
  command("z", "Zulu", "M4 4h2"),
  command("d", "Delta", "M5 5h2"),
  command("plain", "Plain"),
];

describe("ToolbarSettingComponent (#1213)", () => {
  async function renderToolbar(stored: string[]) {
    const ids = signal(stored);
    const item: ToolbarSetting = {
      id: "toolbar-buttons",
      ids,
      commands: () => COMMANDS,
      set: (next) => ids.set(next),
      reset: () => ids.set(["a"]),
    };
    TestBed.resetTestingModule();
    TestBed.overrideComponent(ToolbarSettingComponent, { set: { styleUrl: undefined } });
    const fixture = TestBed.createComponent(ToolbarSettingComponent);
    fixture.componentRef.setInput("item", item);
    // The focus needs elements in the document.
    document.body.replaceChildren(fixture.nativeElement as HTMLElement);
    fixture.autoDetectChanges();
    await fixture.whenStable();
    const el = fixture.nativeElement as HTMLElement;
    const titles = (label: string) =>
      [...el.querySelectorAll(`ul[aria-label="${label}"] .title`)].map((t) => t.textContent);
    const button = (name: string) =>
      el.querySelector<HTMLButtonElement>(`button[aria-label="${name}"]`)!;
    const press = async (name: string) => {
      button(name).focus();
      button(name).click();
      await fixture.whenStable();
    };
    const focused = () => document.activeElement?.getAttribute("aria-label");
    return {
      el,
      ids,
      settle: () => fixture.whenStable(),
      press,
      button,
      focused,
      shown: () => titles("Buttons of the toolbar"),
      others: () => titles("Other commands"),
    };
  }

  it("lists the buttons in order with icon and controls, and the other commands with Add", async () => {
    const { el, shown, others, button } = await renderToolbar(["b", "a"]);
    expect(shown()).toEqual(["Beta", "Alpha"]);
    expect(others()).toEqual(["Delta", "Gamma", "Zulu", "Separator"]);
    expect(el.querySelector("li > svg path")!.getAttribute("d")).toBe("M2 2h2");
    for (const name of ["Move Beta up", "Move Beta down", "Remove Beta", "Add Gamma"]) {
      expect(button(name)).not.toBeNull();
    }
    expect(button("Move Beta up").disabled).toBe(true);
    expect(button("Move Alpha down").disabled).toBe(true);
  });

  it("keeps the focus on the moved entry, on the other button at an end", async () => {
    const { ids, press, focused } = await renderToolbar(["a", "b", "c"]);
    await press("Move Alpha down");
    expect(ids()).toEqual(["b", "a", "c"]);
    expect(focused()).toBe("Move Alpha down");
    await press("Move Alpha down");
    expect(ids()).toEqual(["b", "c", "a"]);
    expect(focused()).toBe("Move Alpha up");
    await press("Move Alpha up");
    await press("Move Alpha up");
    expect(ids()).toEqual(["a", "b", "c"]);
    expect(focused()).toBe("Move Alpha down");
  });

  it("moves past a stored id without a command and keeps it", async () => {
    const { ids, press, shown } = await renderToolbar(["a", "gone", "b"]);
    expect(shown()).toEqual(["Alpha", "Beta"]);
    await press("Move Beta up");
    expect(ids()).toEqual(["b", "gone", "a"]);
    expect(shown()).toEqual(["Beta", "Alpha"]);
  });

  it("adds at the end and removes, with the focus on a neighbour", async () => {
    const { ids, press, focused, el } = await renderToolbar(["a"]);
    await press("Add Gamma");
    expect(ids()).toEqual(["a", "c"]);
    expect(focused()).toBe("Add Zulu");
    await press("Remove Alpha");
    expect(ids()).toEqual(["c"]);
    expect(focused()).toBe("Remove Gamma");
    await press("Remove Gamma");
    expect(ids()).toEqual([]);
    expect(el.textContent).toContain("No button");
    expect(focused()).toBe("Add Alpha");
  });

  it("adds a separator at the end, as often as wanted, and keeps the focus on Add (#1553)", async () => {
    const { ids, press, focused, shown } = await renderToolbar(["a"]);
    await press("Add Separator");
    await press("Add Separator");
    expect(ids()).toEqual(["a", "|", "|"]);
    expect(shown()).toEqual(["Alpha", "Separator", "Separator"]);
    expect(focused()).toBe("Add Separator");
  });

  it("moves and removes a separator by its place, past an id without a command (#1553)", async () => {
    const { ids, press, focused, shown, el, settle } = await renderToolbar([
      "a",
      "|",
      "gone",
      "b",
      "|",
    ]);
    const separatorButton = (action: string, n: number) =>
      el.querySelector<HTMLButtonElement>(`button[data-action="${action}"][data-command="|${n}"]`)!;
    separatorButton("down", 1).click();
    await settle();
    expect(ids()).toEqual(["a", "b", "gone", "|", "|"]);
    expect(shown()).toEqual(["Alpha", "Beta", "Separator", "Separator"]);
    separatorButton("remove", 2).focus();
    separatorButton("remove", 2).click();
    await settle();
    expect(ids()).toEqual(["a", "b", "gone", "|"]);
    await press("Remove Alpha");
    expect(ids()).toEqual(["b", "gone", "|"]);
    expect(focused()).toBe("Remove Beta");
  });

  it("resets to the default and offers Undo with the previous buttons", async () => {
    const { ids, press } = await renderToolbar(["c", "gone", "b"]);
    await press("Reset the buttons of the toolbar");
    expect(ids()).toEqual(["a"]);
    const toasts = TestBed.inject(HxMessageService).messages();
    expect(toasts.map((t) => t.summary)).toEqual(["Toolbar buttons reset"]);
    expect(toasts[0].action!.label).toBe("Undo");
    toasts[0].action!.run();
    expect(ids()).toEqual(["c", "gone", "b"]);
  });

  it("shows no toast when the buttons are already the default", async () => {
    const { press } = await renderToolbar(["a"]);
    await press("Reset the buttons of the toolbar");
    expect(TestBed.inject(HxMessageService).messages()).toEqual([]);
  });
});
