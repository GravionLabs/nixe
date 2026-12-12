// @vitest-environment jsdom
import "@angular/compiler";
import { readFileSync } from "node:fs";
import { signal } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn() }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn() }));

import { CommandRegistry } from "../../core/commands/command-registry";
import { EditorService } from "../../core/editor/editor.service";
import { DocumentService } from "../../core/file/document.service";
import { SettingsService } from "../../core/settings/settings.service";
import type { ViewMode } from "../../core/settings/settings-core";
import { AppActionsService } from "../../core/shell/app-actions.service";
import { NOTE_BAR_SPACE, noteBarSpace } from "../../core/shell/note-bar-space";
import { TabsService } from "../../core/tabs/tabs.service";
import { VaultOpsService } from "../../core/workspace/vault-ops.service";
import { NoteBarComponent } from "./note-bar.component";

const dir = "src/app/features/note-bar";

const IDS = [
  "view-reading",
  "view-live",
  "view-source",
  "zoom-in",
  "zoom-out",
  "zoom-reset",
  "forward",
  "bookmark-note",
  "find",
  "export-html",
  "export-pdf",
];

interface Options {
  view?: "pdf" | "epub" | null;
  path?: string | null;
  canGoBack?: boolean;
  canGoForward?: boolean;
  editing?: boolean;
  blocked?: boolean;
}

function render(options: Options = {}) {
  const ran: string[] = [];
  const path = signal<string | null>(options.path === undefined ? "/vault/Nixe.md" : options.path);
  const mode = signal<ViewMode>("live");
  const view = signal(options.view ?? null);
  const zoom = signal(150);
  const scale = signal(80.4);
  const back = vi.fn();
  const rename = vi.fn().mockResolvedValue("");
  const showError = vi.fn();
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({
    providers: [
      {
        provide: DocumentService,
        useValue: {
          path,
          canGoBack: signal(options.canGoBack ?? true),
          canGoForward: signal(options.canGoForward ?? false),
          back,
        },
      },
      {
        provide: EditorService,
        useValue: {
          mode,
          editing: signal(options.editing ?? false),
          blocked: signal(options.blocked ?? false),
        },
      },
      { provide: SettingsService, useValue: { zoom } },
      {
        provide: TabsService,
        useValue: {
          activeTab: () => ({ view }),
          activePdf: () => (view() === "pdf" ? { scale } : null),
        },
      },
      { provide: VaultOpsService, useValue: { rename } },
      { provide: AppActionsService, useValue: { showError } },
    ],
  });
  TestBed.overrideComponent(NoteBarComponent, {
    set: {
      templateUrl: undefined,
      styleUrl: undefined,
      template: readFileSync(`${dir}/note-bar.component.html`, "utf8"),
    },
  });
  const registry = TestBed.inject(CommandRegistry);
  for (const id of IDS)
    registry.register({ id, group: "View", title: id, run: () => void ran.push(id) });
  const fixture = TestBed.createComponent(NoteBarComponent);
  const settle = () => fixture.detectChanges();
  settle();
  const el = fixture.nativeElement as HTMLElement;
  const q = <T extends HTMLElement = HTMLButtonElement>(s: string) => document.querySelector<T>(s)!;
  const click = (s: string) => {
    q(s).click();
    settle();
  };
  const modes = () => [...el.querySelectorAll<HTMLButtonElement>(".modes button")];
  const menuItem = (label: string) =>
    [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(
      (item) => item.textContent!.trim() === label,
    )!;
  return {
    fixture,
    el,
    q,
    click,
    settle,
    modes,
    menuItem,
    ran,
    path,
    mode,
    view,
    zoom,
    back,
    rename,
    showError,
  };
}

describe("NoteBarComponent", () => {
  beforeAll(() => {
    TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting());
  });
  beforeEach(() => {
    document.body.innerHTML = "";
  });

  it("is a toolbar with back, the view modes, the zoom and more, and no menu button", () => {
    const r = render();
    expect(r.el.getAttribute("role")).toBe("toolbar");
    expect(r.el.getAttribute("aria-label")).toBe("Note");
    expect(r.el.querySelector(".menu-button")).toBeNull();
    expect(r.modes().map((b) => b.getAttribute("aria-label"))).toEqual([
      "Reading",
      "Live preview",
      "Source",
    ]);
    expect(r.q(".zoom").textContent!.trim()).toBe("Aa");
    r.click(".back");
    expect(r.back).toHaveBeenCalled();
  });

  it("disables back without history", () => {
    expect(render({ canGoBack: false }).q(".back").disabled).toBe(true);
  });

  it("presses the mode of the editor and runs the command of the tapped one", () => {
    const r = render();
    const pressed = () => r.modes().map((b) => b.getAttribute("aria-pressed"));
    expect(pressed()).toEqual(["false", "true", "false"]);
    r.modes()[2]!.click();
    r.settle();
    expect(r.ran).toEqual(["view-source"]);
    // The editor did not switch: the control still shows its mode.
    expect(pressed()).toEqual(["false", "true", "false"]);
    r.mode.set("reading");
    r.settle();
    expect(pressed()).toEqual(["true", "false", "false"]);
  });

  it.each([
    ["without a note", { path: null }],
    ["while an external change holds the editor", { editing: true, blocked: true }],
  ])("disables the view modes %s", (_name, options) => {
    expect(
      render(options)
        .modes()
        .every((b) => b.disabled),
    ).toBe(true);
  });

  it.each(["pdf", "epub"] as const)("hides the view modes on a %s tab", (view) => {
    const r = render({ view });
    expect(r.el.querySelector("hx-select-button")).toBeNull();
  });

  it("zooms from the popover of Aa", () => {
    const r = render();
    expect(document.querySelector(".zoom-level")).toBeNull();
    r.click(".zoom");
    expect(r.q(".zoom").getAttribute("aria-expanded")).toBe("true");
    expect(r.q(".zoom-level").textContent).toContain("150%");
    expect(r.q(".zoom-level").getAttribute("aria-label")).toBe("Reset zoom (150%)");
    r.click(".zoom-out");
    r.click(".zoom-level");
    r.click(".zoom-in");
    expect(r.ran).toEqual(["zoom-out", "zoom-reset", "zoom-in"]);
  });

  it("shows the zoom of the active PDF", () => {
    const r = render({ view: "pdf" });
    r.click(".zoom");
    expect(r.q(".zoom-level").textContent).toContain("80%");
  });

  it("holds forward, bookmark, find, rename and export in the more menu", () => {
    const r = render({ canGoForward: true });
    r.click(".more");
    const labels = [...document.querySelectorAll('[role="menuitem"]')].map((i) =>
      i.textContent!.trim(),
    );
    expect(labels).toEqual([
      "forward",
      "bookmark-note",
      "find",
      "Rename…",
      "export-html",
      "export-pdf",
    ]);
    r.menuItem("bookmark-note").click();
    r.settle();
    expect(r.ran).toEqual(["bookmark-note"]);
  });

  it("disables forward without history and rename without a note", () => {
    const r = render({ path: null });
    r.click(".more");
    expect(r.menuItem("forward").getAttribute("aria-disabled")).toBe("true");
    expect(r.menuItem("Rename…").getAttribute("aria-disabled")).toBe("true");
  });

  async function openRename(r: ReturnType<typeof render>) {
    r.click(".more");
    r.menuItem("Rename…").click();
    r.settle();
    await r.fixture.whenStable();
    r.settle();
    return r.q<HTMLInputElement>("#note-rename-form input");
  }

  const submit = async (r: ReturnType<typeof render>) => {
    r.q<HTMLFormElement>("#note-rename-form").dispatchEvent(
      new Event("submit", { cancelable: true }),
    );
    await r.fixture.whenStable();
    r.settle();
  };

  it("renames the note from the dialog", async () => {
    const r = render();
    const input = await openRename(r);
    expect(input.value).toBe("Nixe.md");
    input.value = "Nix";
    input.dispatchEvent(new Event("input"));
    await submit(r);
    expect(r.rename).toHaveBeenCalledWith("/vault/Nixe.md", "Nix");
    expect(document.querySelector("#note-rename-form")).toBeNull();
  });

  it("renames nothing for an unchanged name and reports a failed rename", async () => {
    const r = render();
    await openRename(r);
    await submit(r);
    expect(r.rename).not.toHaveBeenCalled();
    r.rename.mockRejectedValueOnce(new Error("taken"));
    const input = await openRename(r);
    input.value = "Other";
    input.dispatchEvent(new Event("input"));
    await submit(r);
    expect(r.showError).toHaveBeenCalledWith(expect.stringContaining("taken"));
  });

  it("writes the room it takes into --nixe-note-bar-space and takes it back", () => {
    let measure: () => void = () => undefined;
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(callback: () => void) {
          measure = callback;
        }
        observe(): void {}
        disconnect(): void {}
      },
    );
    const r = render();
    Object.defineProperty(r.el, "offsetHeight", { value: 54 });
    r.el.style.bottom = "8px";
    measure();
    expect(document.documentElement.style.getPropertyValue(NOTE_BAR_SPACE)).toBe("70px");
    expect(noteBarSpace()).toBe(70);
    r.fixture.destroy();
    expect(noteBarSpace()).toBe(0);
    vi.unstubAllGlobals();
  });

  it("adds that room below the text of the editor and the reading view, and wraps", () => {
    const editor = readFileSync("src/app/features/editor/editor-extensions.ts", "utf8");
    const viewer = readFileSync("src/app/features/viewer/viewer.component.css", "utf8");
    for (const source of [editor, viewer])
      expect(source).toContain("var(--nixe-note-bar-space, 0px)");
    const css = readFileSync(`${dir}/note-bar.component.css`, "utf8");
    expect(css).toContain("flex-wrap: wrap");
    expect(css).toContain("env(safe-area-inset-bottom, 0px)");
  });

  it("gives the bar and the zoom popover 44px targets", () => {
    expect(readFileSync("src/styles.scss", "utf8")).toMatch(
      /:is\(app-note-bar, \.note-bar-zoom\) :is\(\.hx-button, \.hx-select-button-option\) \{\s*min-height: 44px;\s*min-width: 44px;/,
    );
  });

  it("asks for the safe areas with viewport-fit=cover", () => {
    expect(readFileSync("src/index.html", "utf8")).toContain("viewport-fit=cover");
  });
});
