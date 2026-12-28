// @vitest-environment jsdom
import "@angular/compiler";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { Input, ViewChild, signal } from "@angular/core";
import { clearTranslations, loadTranslations } from "@angular/localize";
import { TestBed } from "@angular/core/testing";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { provideHxAppInfo, provideHxSettings } from "@gravionlabs/helix-app";
import { provideHxTheme } from "@gravionlabs/helix-ui";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

import { parseTranslations } from "../../core/i18n/language";
import { backend } from "../../core/file/backend";
import { HX_SETTINGS_OPTIONS } from "../../core/settings/settings-options";
import { WorkspaceService } from "../../core/workspace/workspace.service";
import { GitTokenSettingComponent } from "./git-token-setting.component";
import { LocationsSettingComponent } from "./locations-setting.component";
import { SettingsComponent } from "./settings.component";
import { ShortcutSettingComponent } from "./shortcut-setting.component";
import { ToolbarSettingComponent } from "./toolbar-setting.component";
import { UnmappedSettingComponent } from "./unmapped-setting.component";

const rows = [
  GitTokenSettingComponent,
  LocationsSettingComponent,
  ShortcutSettingComponent,
  ToolbarSettingComponent,
  UnmappedSettingComponent,
];
// The specs compile with JIT, which does not register signal inputs and queries (settings.component.spec.ts).
for (const row of rows) Input({ isSignal: true, required: true } as Input)(row.prototype, "item");
for (const name of ["shortcutRow", "tokenRow", "locationsRow", "toolbarRow", "unmappedRow"]) {
  ViewChild(name, { isSignal: true } as { static: false })(SettingsComponent.prototype, name);
}

/** The settings view started with the real German translation file (docs/frontend/i18n.md). */
describe("SettingsComponent in German", () => {
  beforeAll(() => {
    const file = resolve(__dirname, "../../../locale/messages.de.json");
    const translations = parseTranslations(JSON.parse(readFileSync(file, "utf8")));
    if (translations === null) throw new Error("messages.de.json has no translations");
    loadTranslations(translations);
    TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting());
  });

  afterAll(() => clearTranslations());

  beforeEach(() => {
    window.matchMedia = (() => ({
      matches: false,
      addEventListener: () => undefined,
    })) as unknown as typeof window.matchMedia;
    Element.prototype.scrollIntoView ??= () => undefined;
    localStorage.clear();
    // The search reads the sections of every page.
    vi.spyOn(backend, "locationsList").mockResolvedValue({ variables: {} });
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        {
          provide: WorkspaceService,
          useValue: { vaultRoot: signal(null), inboxRole: signal(null) },
        },
        provideHxAppInfo({ version: "1.4.0" }),
        provideHxTheme({ storageKey: null }),
        provideHxSettings(HX_SETTINGS_OPTIONS),
      ],
    });
    for (const component of [SettingsComponent, ...rows]) {
      TestBed.overrideComponent(component, { set: { styleUrl: undefined } });
    }
  });

  async function render() {
    const fixture = TestBed.createComponent(SettingsComponent);
    document.body.append(fixture.nativeElement);
    await fixture.whenStable();
    fixture.detectChanges();
    return { fixture, el: fixture.nativeElement as HTMLElement };
  }

  const texts = (el: HTMLElement, selector: string) =>
    [...el.querySelectorAll(selector)].map((n) => n.textContent!.replace(/\s+/g, " ").trim());

  it("names the groups and helix's pages in German", async () => {
    const { el, fixture } = await render();
    const tree = texts(el, ".hx-tree-node-label");
    expect(tree).toContain("Erscheinungsbild & Verhalten");
    expect(tree).toContain("Erscheinungsbild");
    expect(tree).toContain("Allgemein");
    for (const english of ["Appearance & Behavior", "Appearance", "General"])
      expect(tree).not.toContain(english);
    expect(texts(el, ".hx-settings-header h1")).toEqual([
      "Erscheinungsbild & Verhalten › Erscheinungsbild",
    ]);
    fixture.nativeElement.remove();
  });

  it("shows every text of helix's Theme and Fonts sections in German", async () => {
    const { el, fixture } = await render();
    expect(texts(el, ".hx-settings-page h2").slice(0, 2)).toEqual(["Farbschema", "Schriften"]);
    const page = el.querySelector(".hx-settings-page")!;
    for (const german of [
      "Farbschema",
      "Hell",
      "Dunkel",
      "System",
      "Dichte",
      "Komfortabel",
      "Kompakt",
      "Schriftart der Oberfläche",
      "Schriftgröße der Oberfläche",
    ])
      expect(page.textContent).toContain(german);
    expect(page.querySelector('input[placeholder="Standard"]')).not.toBeNull();
    expect(page.querySelector('input[placeholder="Default"]')).toBeNull();
    const helix = [...page.querySelectorAll("section")].slice(0, 2);
    expect(helix).toHaveLength(2);
    const own = helix.map((s) => s.textContent).join(" ");
    expect(own).not.toMatch(/\b(Theme|Light|Dark|Density|Comfortable|Compact|Fonts|UI font)\b/);
    fixture.nativeElement.remove();
  });

  it("shows the example of a variable name in German (#1997)", () => {
    const fixture = TestBed.createComponent(LocationsSettingComponent);
    fixture.componentRef.setInput("item", {
      id: "location-variables",
      variables: () => [],
      reserved: [],
    });
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('input[aria-label="Variablenname"]')!.getAttribute("placeholder")).toBe(
      "Bücher",
    );
  });

  it("finds the pages by their German names with the search of the view", async () => {
    const { el, fixture } = await render();
    const search = el.querySelector<HTMLInputElement>('input[type="search"]')!;
    for (const [query, page] of [
      ["erscheinungsbild", "Erscheinungsbild"],
      ["allgemein", "Sprache"],
    ]) {
      // "Allgemein" is a group: the search matches it through the items of its pages.
      search.value = query;
      search.dispatchEvent(new Event("input"));
      await fixture.whenStable();
      fixture.detectChanges();
      expect(texts(el, ".hx-tree-node-label")).toContain(page);
    }
    fixture.nativeElement.remove();
  });
});
