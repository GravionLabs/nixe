// @vitest-environment jsdom
import "@angular/compiler";
import { readFileSync } from "node:fs";
import { Input, signal } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

import { CommandRegistry } from "../../core/commands/command-registry";
import { ShortcutService } from "../../core/commands/shortcut.service";
import type { SettingItem } from "../../core/settings/settings-registry";
import { SettingsPageService } from "../../core/settings/settings-page.service";
import { GitTokenSettingComponent } from "./git-token-setting.component";
import { LocationsSettingComponent } from "./locations-setting.component";
import { SettingsComponent } from "./settings.component";
import { ShortcutSettingComponent } from "./shortcut-setting.component";

const rows = [GitTokenSettingComponent, LocationsSettingComponent, ShortcutSettingComponent];
// The specs compile with JIT, which does not register signal inputs: declare those of the rows.
for (const row of rows) Input({ isSignal: true, required: true } as Input)(row.prototype, "item");

const button = (el: HTMLElement, text: string) =>
  [...el.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === text);

describe("SettingsComponent Helix controls (#690)", () => {
  beforeAll(() => TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting()));

  const set = {
    toggle: vi.fn(),
    select: vi.fn(),
    text: vi.fn(),
    number: vi.fn(),
    action: vi.fn(),
  };

  function renderControls() {
    const items: SettingItem[] = [
      {
        kind: "toggle",
        id: "wrap",
        label: "Wrap lines",
        description: "Long lines break.",
        get: () => true,
        set: set.toggle,
      },
      {
        kind: "select",
        id: "mode",
        label: "Mode",
        options: [
          { value: "", label: "None" },
          { value: "dark", label: "Dark" },
        ],
        get: () => "",
        set: set.select,
      },
      { kind: "text", id: "font", label: "Font", get: () => "Inter", set: set.text },
      {
        kind: "number",
        id: "size",
        label: "Size",
        min: 8,
        max: 32,
        get: () => 14,
        set: set.number,
      },
      { kind: "action", id: "run", label: "Import", buttonLabel: "Import now", run: set.action },
      { kind: "shortcut", id: "key", label: "Save note", commandId: "save" },
    ];
    const section = { id: "all", title: "All", items };
    const page = {
      sections: signal([section]),
      listed: signal([section]),
      query: signal(""),
      selectedId: signal("all"),
      select: vi.fn(),
      refreshObsidian: vi.fn().mockResolvedValue(undefined),
      loadLocations: vi.fn().mockResolvedValue(undefined),
    };
    const shortcuts = {
      cancel: vi.fn(),
      pending: () => null,
      recordingId: () => null,
      display: () => "Ctrl+S",
      isDefault: () => true,
    };
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        { provide: SettingsPageService, useValue: page },
        { provide: ShortcutService, useValue: shortcuts },
        { provide: CommandRegistry, useValue: { get: () => ({ id: "save" }) } },
      ],
    });
    for (const component of [SettingsComponent, ...rows]) {
      TestBed.overrideComponent(component, { set: { styleUrl: undefined } });
    }
    const fixture = TestBed.createComponent(SettingsComponent);
    document.body.append(fixture.nativeElement);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    return { fixture, el, page };
  }

  it("puts each setting in a field of its section, labelled and described", async () => {
    const { el, fixture } = renderControls();
    await fixture.whenStable();
    expect(el.querySelectorAll('.group[aria-label="All"] hx-field')).toHaveLength(6);
    for (const id of ["wrap", "mode", "font", "size"]) {
      expect(el.querySelector(`label[for="setting-${id}"]`)).toBeTruthy();
    }
    const toggle = el.querySelector("#setting-wrap")!;
    expect(toggle.matches('input[type="checkbox"].hx-switch')).toBe(true);
    const hint = el.querySelector(`#${toggle.getAttribute("aria-describedby")}`);
    expect(hint!.textContent).toBe("Long lines break.");
    expect(el.querySelector("#setting-font")!.classList.contains("hx-input")).toBe(true);
    expect(el.querySelector("#setting-size")!.classList.contains("hx-input")).toBe(true);
    expect(el.querySelector("hx-select #setting-mode")!.textContent!.trim()).toBe("None");
    expect(el.querySelector("select")).toBeNull();
    fixture.nativeElement.remove();
  });

  it("shows one section without frame or legend, search results with one (#722)", () => {
    const { el, fixture, page } = renderControls();
    expect(el.querySelector("hx-fieldset")).toBeNull();
    page.query.set("wrap");
    fixture.detectChanges();
    expect(el.querySelector("hx-fieldset legend")!.textContent!.trim()).toBe("All");
    expect(el.querySelectorAll("hx-fieldset hx-field")).toHaveLength(6);
    expect(el.querySelector(".group")).toBeNull();
    fixture.nativeElement.remove();
  });

  it("puts the search field above the section navigation and keeps its behaviour (#722)", () => {
    const { el, fixture, page } = renderControls();
    const search = el.querySelector<HTMLInputElement>('.side input[type="search"]')!;
    expect(search.nextElementSibling!.tagName).toBe("NAV");
    expect(el.querySelector('.content input[type="search"]')).toBeNull();
    expect(el.querySelector("nav [aria-current=page]")).toBeTruthy();
    search.value = "wrap";
    search.dispatchEvent(new Event("input"));
    fixture.detectChanges();
    expect(page.query()).toBe("wrap");
    expect(el.querySelector("nav [aria-current]")).toBeNull();
    fixture.nativeElement.remove();
  });

  it("applies a change of each control", () => {
    // jsdom has no scrolling; the open listbox scrolls to its active option.
    Element.prototype.scrollIntoView ??= () => undefined;
    const { el, fixture } = renderControls();
    const change = (selector: string, value: string) => {
      const input = el.querySelector<HTMLInputElement>(selector)!;
      input.value = value;
      input.dispatchEvent(new Event("change"));
    };
    el.querySelector<HTMLInputElement>("#setting-wrap")!.click();
    expect(set.toggle).toHaveBeenCalledWith(false);
    change("#setting-font", "Mono");
    expect(set.text).toHaveBeenCalledWith("Mono");
    change("#setting-size", "18");
    expect(set.number).toHaveBeenCalledWith(18);
    el.querySelector<HTMLButtonElement>("#setting-mode")!.click();
    fixture.detectChanges();
    const dark = [...document.querySelectorAll<HTMLElement>(".hx-select-option")].find(
      (o) => o.textContent!.trim() === "Dark",
    )!;
    dark.click();
    expect(set.select).toHaveBeenCalledWith("dark");
    button(el, "Import now")!.click();
    expect(set.action).toHaveBeenCalled();
    fixture.nativeElement.remove();
  });

  it("uses no raw control in the template (#690)", () => {
    const html = ["settings", "git-token-setting", "locations-setting", "shortcut-setting"]
      .map((name) => readFileSync(`src/app/features/settings/${name}.component.html`, "utf8"))
      .join("");
    const raw = [...html.matchAll(/<(button|input|select|textarea)\b((?:"[^"]*"|[^>"])*)>/g)]
      .filter((m) => !/\shx-(button|input|switch|checkbox)\b/.test(m[2]))
      .map((m) => m[0]);
    expect(raw).toEqual([]);
  });
});
