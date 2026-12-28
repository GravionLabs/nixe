// @vitest-environment jsdom
import "@angular/compiler";
import { readFileSync } from "node:fs";
import { Input, ViewChild, signal } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { HxSettingsRegistry, provideHxSettings } from "@gravionlabs/helix-app";
import { provideHxAppInfo } from "@gravionlabs/helix-app";
import { provideHxTheme } from "@gravionlabs/helix-ui";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

import { CommandRegistry } from "../../core/commands/command-registry";
import { ShortcutService } from "../../core/commands/shortcut.service";
import { backend } from "../../core/file/backend";
import { GitService } from "../../core/git/git.service";
import { SettingsPageService } from "../../core/settings/settings-page.service";
import { PluginState } from "../../core/plugins/plugin-state";
import { PluginUnmapped } from "../../core/plugins/plugin-unmapped";
import { HX_SETTINGS_OPTIONS } from "../../core/settings/settings-options";
import { MobileShellService } from "../../core/shell/mobile-shell.service";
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
// The specs compile with JIT, which does not register signal inputs: declare those of the rows.
for (const row of rows) Input({ isSignal: true, required: true } as Input)(row.prototype, "item");
// The same for the signal queries of the host: the templates of the custom rows.
for (const name of ["shortcutRow", "tokenRow", "locationsRow", "toolbarRow", "unmappedRow"]) {
  ViewChild(name, { isSignal: true } as { static: false })(SettingsComponent.prototype, name);
}

const button = (el: HTMLElement, text: string) =>
  [...el.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === text);

describe("SettingsComponent, the host of hx-settings-view (#730)", () => {
  beforeAll(() => TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting()));

  beforeEach(() => {
    window.matchMedia = (() => ({
      matches: false,
      addEventListener: () => undefined,
    })) as unknown as typeof window.matchMedia;
    // jsdom has no scrolling; the tree scrolls to its selected node.
    Element.prototype.scrollIntoView ??= () => undefined;
    localStorage.clear();
    vi.spyOn(backend, "locationsList").mockResolvedValue({ variables: { Books: "/demo/Books" } });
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
    TestBed.inject(CommandRegistry).register({
      id: "save",
      title: "Save note",
      shortcut: "Mod+S",
      run: () => undefined,
    });
  });

  async function render() {
    const fixture = TestBed.createComponent(SettingsComponent);
    document.body.append(fixture.nativeElement);
    await fixture.whenStable();
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    const page = TestBed.inject(SettingsPageService);
    const open = async (id: string) => {
      page.select(id);
      await fixture.whenStable();
      fixture.detectChanges();
    };
    return { fixture, el, page, open };
  }

  const heading = (el: HTMLElement) =>
    el.querySelector(".hx-settings-header h1")!.textContent!.replace(/\s+/g, " ").trim();

  it("shows the helix Appearance page with nixe's sections and focuses the search", async () => {
    const { el, fixture } = await render();
    expect(el.getAttribute("role")).toBe("region");
    expect(el.getAttribute("aria-label")).toBe("Settings");
    expect(heading(el)).toBe("Appearance & Behavior › Appearance");
    expect([...el.querySelectorAll(".hx-settings-page h2")].map((h) => h.textContent)).toEqual([
      "Theme",
      "Fonts",
      "Notes",
      "Themes and snippets",
      "Toolbar",
    ]);
    expect(el.querySelector("app-toolbar-setting")).toBeTruthy();
    expect(el.querySelector("hx-select-button")).toBeTruthy();
    expect(document.activeElement).toBe(el.querySelector('input[type="search"]'));
    fixture.nativeElement.remove();
  });

  it("opens the page that select names, and the old id general on About", async () => {
    const { el, fixture, open } = await render();
    await open("sync");
    expect(heading(el)).toBe("Sync & Tools › Sync");
    await open("general");
    expect(heading(el)).toBe("General › About");
    fixture.nativeElement.remove();
  });

  it("renders the shortcut rows and starts a recording", async () => {
    const { el, fixture, open } = await render();
    await open("shortcuts");
    const chip = el.querySelector<HTMLButtonElement>(
      "app-shortcut-setting #setting-shortcut-save",
    )!;
    expect(chip.closest("hx-field")!.textContent).toContain("Save note");
    chip.click();
    fixture.detectChanges();
    expect(TestBed.inject(ShortcutService).recordingId()).toBe("save");
    expect(el.querySelector("app-shortcut-setting button.key.recording")).toBeTruthy();
    fixture.nativeElement.remove();
  });

  it("renders the token row on the Sync page and saves a token", async () => {
    const save = vi.spyOn(TestBed.inject(GitService), "saveToken").mockResolvedValue();
    const { el, fixture, open } = await render();
    await open("sync");
    const row = el.querySelector("app-git-token-setting")!;
    expect(row.closest("hx-field")!.textContent).toContain("Access token");
    expect(row.textContent).toContain("No token stored");
    const input = row.querySelector<HTMLInputElement>("input")!;
    input.value = "ghp_secret";
    button(row as HTMLElement, "Save token")!.click();
    await fixture.whenStable();
    expect(save).toHaveBeenCalledWith("ghp_secret");
    fixture.nativeElement.remove();
  });

  it("renders the locations row with the variables of the device", async () => {
    const { el, fixture, open } = await render();
    await open("locations");
    const list = el.querySelector('app-locations-setting ul[aria-label="Location variables"]')!;
    expect(list.textContent).toContain("$Books");
    expect(list.textContent).toContain("/demo/Books");
    fixture.nativeElement.remove();
  });

  it("renders the note of a plugin that used unmapped API below its switch (#1985)", async () => {
    const state = TestBed.inject(PluginState);
    // The first listing of no vault empties the list: let it pass.
    TestBed.tick();
    state.plugins.set([
      {
        id: "demo",
        name: "Demo",
        version: "1.0.0",
        error: null,
        enabled: true,
        changed: false,
        sha256: "ab",
      },
    ]);
    const report = TestBed.inject(PluginUnmapped).start("demo");
    const { el, fixture, open } = await render();
    await open("plugins");
    expect(el.querySelector("app-unmapped-setting")).toBeNull();
    report("app.plugins");
    await fixture.whenStable();
    fixture.detectChanges();
    const row = el.querySelector("app-unmapped-setting")!;
    expect(row.closest("hx-field")!.textContent).toContain("Missing in Nixe for Demo");
    expect(row.textContent).toContain("app.plugins");
    fixture.nativeElement.remove();
  });

  it("finds the token with the search field of the view", async () => {
    const { el, fixture } = await render();
    const search = el.querySelector<HTMLInputElement>('input[type="search"]')!;
    search.value = "keychain";
    search.dispatchEvent(new Event("input"));
    await fixture.whenStable();
    fixture.detectChanges();
    const tree = [...el.querySelectorAll(".hx-tree-node-label")].map((n) => n.textContent!.trim());
    expect(tree).toEqual(["Sync & Tools", "Sync"]);
    fixture.nativeElement.remove();
  });

  it("takes the custom rows back when the host goes", async () => {
    const { fixture } = await render();
    const tokenShown = () =>
      TestBed.inject(HxSettingsRegistry)
        .resolve("sync")!
        .sections()[0]
        .items.some((i) => i.id === "git-token");
    expect(tokenShown()).toBe(true);
    fixture.destroy();
    expect(tokenShown()).toBe(false);
  });

  it("shows the list or one page in the mobile shell (#1442)", async () => {
    TestBed.inject(MobileShellService).active.set(true);
    TestBed.inject(SettingsPageService).select("");
    const { el, open } = await render();
    expect(el.querySelector("hx-settings-view")!.classList).toContain("hx-settings-view-narrow");
    // The grouped list of helix-app instead of the tree of the desktop (#1460).
    expect(el.querySelector("hx-grouped-list")).not.toBeNull();
    expect(el.querySelector("hx-tree")).toBeNull();
    expect(el.querySelector(".hx-settings-page")).toBeNull();
    await open("sync");
    expect(el.querySelector(".hx-settings-page")).not.toBeNull();
    expect(el.querySelector<HTMLElement>(".hx-settings-nav")!.hidden).toBe(true);
  });

  it("keeps the list beside the page outside the mobile shell (#1442)", async () => {
    const { el } = await render();
    expect(el.querySelector("hx-settings-view")!.classList).not.toContain(
      "hx-settings-view-narrow",
    );
    expect(el.querySelector(".hx-settings-page")).not.toBeNull();
    expect(el.querySelector<HTMLElement>(".hx-settings-nav")!.hidden).toBe(false);
  });

  it("uses no raw control in the templates (#690)", () => {
    const html = [
      "settings",
      "git-token-setting",
      "locations-setting",
      "shortcut-setting",
      "toolbar-setting",
      "unmapped-setting",
    ]
      .map((name) => readFileSync(`src/app/features/settings/${name}.component.html`, "utf8"))
      .join("");
    const raw = [...html.matchAll(/<(button|input|select|textarea)\b((?:"[^"]*"|[^>"])*)>/g)]
      .filter((m) => !/\shx-(button|input|switch|checkbox)\b/.test(m[2]))
      .map((m) => m[0]);
    expect(raw).toEqual([]);
  });

  it("adds no search or layout of its own: the template is the view and the row templates", () => {
    const html = readFileSync("src/app/features/settings/settings.component.html", "utf8");
    expect(html.replace(/\s+/g, " ")).toContain(
      '<hx-settings-view [narrow]="mobileShell.active()" [(page)]="page.page" [(collapsed)]="page.collapsed" />',
    );
    expect(html).not.toMatch(/type="search"|<nav\b/);
  });
});
