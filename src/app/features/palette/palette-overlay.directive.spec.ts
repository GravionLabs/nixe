// @vitest-environment jsdom
import "@angular/compiler";
import { Component, signal } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import type { ComponentFixture } from "@angular/core/testing";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { HxCommandPalette } from "@gravionlabs/helix-app";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

import { PaletteService } from "../../core/commands/palette.service";
import { EditorService } from "../../core/editor/editor.service";
import { DocumentService } from "../../core/file/document.service";
import { SearchService } from "../../core/index/search.service";
import { LinkPasteService } from "../../core/links/link-paste.service";
import { NewLinkService } from "../../core/links/new-link.service";
import { ReaderTabsService } from "../../core/links/reader-tabs.service";
import { OutlineService } from "../../core/outline/outline.service";
import { ShellService } from "../../core/shell/shell.service";
import { SwitcherService } from "../../core/switcher/switcher.service";
import { TabsService } from "../../core/tabs/tabs.service";
import { TemplateService } from "../../core/templates/template.service";
import { RecentPickerService } from "../../core/workspace/recent-picker.service";
import { VaultOpsService } from "../../core/workspace/vault-ops.service";
import { WorkspaceService } from "../../core/workspace/workspace.service";
import { PaletteOverlayDirective } from "./palette-overlay.directive";

const match = (title: string) => ({
  entry: { path: `${title}.md`, title, aliases: [] },
  label: title,
  isAlias: false,
  score: 0,
  ranges: [],
  scattered: false,
});

@Component({
  selector: "app-host",
  imports: [HxCommandPalette, PaletteOverlayDirective],
  template: `<hx-command-palette appPaletteOverlay #o="appPaletteOverlay" [delay]="o.delay" />`,
})
class HostComponent {}

describe("PaletteOverlayDirective", () => {
  /** The notes the vault lists; empty while it still loads. */
  const notes = signal<ReturnType<typeof match>[]>([]);
  const openPreview = vi.fn();
  const createNoteForLink = vi.fn();
  let fixture: ComponentFixture<HostComponent>;

  beforeAll(() => {
    TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting());
  });

  beforeEach(() => {
    vi.clearAllMocks();
    notes.set([]);
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        {
          provide: SwitcherService,
          useValue: {
            search: () => ({ matches: notes(), truncated: false }),
            hasNoteNamed: () => false,
            load: vi.fn(),
          },
        },
        { provide: WorkspaceService, useValue: { vaultRoot: signal("/v") } },
        { provide: TabsService, useValue: { openPreview } },
        { provide: VaultOpsService, useValue: { createNoteForLink } },
        { provide: OutlineService, useValue: {} },
        { provide: TemplateService, useValue: {} },
        { provide: RecentPickerService, useValue: {} },
        { provide: LinkPasteService, useValue: {} },
        { provide: NewLinkService, useValue: {} },
        { provide: DocumentService, useValue: {} },
        { provide: EditorService, useValue: {} },
        { provide: ReaderTabsService, useValue: {} },
        { provide: SearchService, useValue: {} },
        { provide: ShellService, useValue: {} },
      ],
    });
    fixture = TestBed.createComponent(HostComponent);
    fixture.autoDetectChanges();
  });

  afterEach(() => {
    fixture.destroy();
    document.body.replaceChildren();
    document.documentElement.removeAttribute("style");
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  const input = () => document.querySelector<HTMLInputElement>("hx-quick-pick input")!;
  const selected = () =>
    document.querySelector('[role="option"][aria-selected="true"]')?.textContent?.trim();
  const press = async (key: string) => {
    input().dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));
    await fixture.whenStable();
  };

  /** Opens the palette and types `text` while the notes are not there yet. */
  async function type(text: string): Promise<void> {
    TestBed.inject(PaletteService).open();
    await fixture.whenStable();
    input().value = text;
    input().dispatchEvent(new Event("input", { bubbles: true }));
    await vi.waitFor(() => expect(selected()).toBe(`Create “${text}”`));
  }

  it("selects the note that arrives after the text was typed", async () => {
    await type("alph");
    notes.set([match("Alpha")]);
    await fixture.whenStable();
    expect(selected()).toContain("Alpha");
    await press("Enter");
    expect(openPreview).toHaveBeenCalledWith("/v/Alpha.md");
    expect(createNoteForLink).not.toHaveBeenCalled();
  });

  it("keeps the row a key selected when notes arrive", async () => {
    await type("alph");
    await press("ArrowDown");
    notes.set([match("Alpha")]);
    await fixture.whenStable();
    expect(selected()).toBe("Create “alph”");
  });

  it("selects the first row again when the palette opens again", async () => {
    notes.set([match("Alpha"), match("Beta")]);
    const palette = TestBed.inject(PaletteService);
    palette.open();
    await fixture.whenStable();
    await press("ArrowDown");
    expect(selected()).toContain("Beta");
    palette.close();
    await fixture.whenStable();
    palette.open();
    await fixture.whenStable();
    expect(selected()).toContain("Alpha");
  });

  const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15";
  const DESKTOP = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/605.1.15";

  it.each([
    ["leaves room for the keyboard on an iPhone in landscape", IPHONE, 900, "calc(100dvh - 10rem)"],
    ["leaves room for the keyboard in a narrow window", DESKTOP, 400, "calc(100dvh - 10rem)"],
    ["keeps the height of Helix in a wide desktop window", DESKTOP, 1200, ""],
  ])("%s", async (_name, userAgent, width, height) => {
    vi.spyOn(navigator, "userAgent", "get").mockReturnValue(userAgent);
    vi.stubGlobal("innerWidth", width);
    TestBed.inject(PaletteService).open();
    await fixture.whenStable();
    expect(input()).not.toBeNull();
    expect(document.documentElement.style.getPropertyValue("--h-command-palette-max-height")).toBe(
      height,
    );
  });
});
