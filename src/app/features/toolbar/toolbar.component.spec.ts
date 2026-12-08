// @vitest-environment jsdom
import "@angular/compiler";
import { readFileSync } from "node:fs";
import { signal } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { By } from "@angular/platform-browser";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { HxTooltip } from "@gravionlabs/helix-ui";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn() }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn() }));

import type { Command } from "../../core/commands/command-registry";
import { CommandRegistry } from "../../core/commands/command-registry";
import { EditorService } from "../../core/editor/editor.service";
import { DocumentService } from "../../core/file/document.service";
import { ScriptsService } from "../../core/scripts/scripts.service";
import { script } from "../../core/scripts/scripts.testing";
import { ShellService } from "../../core/shell/shell.service";
import { TerminalService } from "../../core/terminal/terminal.service";
import { ShortcutService } from "../../core/commands/shortcut.service";
import { DEFAULT_TOOLBAR_COMMANDS } from "../../core/settings/settings-core";
import { SettingsService } from "../../core/settings/settings.service";
import { VaultOpsService } from "../../core/workspace/vault-ops.service";
import { WorkspaceService } from "../../core/workspace/workspace.service";
import { ToolbarComponent } from "./toolbar.component";
import { TOOLBAR_MENU } from "./toolbar-commands";

function render(opts: {
  path: string | null;
  editing: boolean;
  blocked?: boolean;
  vault?: boolean;
  mode?: "live" | "source" | "reading";
  terminal?: boolean;
  pinned?: ReturnType<typeof script>[];
  unavailable?: string[];
}) {
  const start = vi.fn();
  const back = vi.fn();
  const forward = vi.fn();
  const show = vi.fn();
  const reveal = vi.fn().mockResolvedValue(undefined);
  const rename = vi.fn().mockResolvedValue("/v/new.md");
  const editing = signal(opts.editing);
  const blocked = signal(opts.blocked ?? false);
  const mode = signal<"live" | "source" | "reading">(opts.mode ?? "live");
  const propertiesDisplay = signal<"visible" | "folded" | "hidden">("folded");
  const terminalAvailable = signal(opts.terminal ?? false);
  const terminalOpen = signal(false);
  const toolbarCommands = signal([...DEFAULT_TOOLBAR_COMMANDS]);
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({
    providers: [
      { provide: ScriptsService, useValue: { pinned: signal(opts.pinned ?? []), start } },
      {
        provide: TerminalService,
        useValue: { available: terminalAvailable, open: terminalOpen },
      },
      {
        provide: ShortcutService,
        useValue: {
          keys: (id: string) => KEYS[id] ?? [],
          display: (id: string) => (KEYS[id] ?? []).join("+"),
          aria: (id: string) => (id === "toggle-terminal" ? "Control+`" : null),
        },
      },
      { provide: EditorService, useValue: { editing, blocked, mode } },
      {
        provide: DocumentService,
        useValue: {
          path: signal(opts.path),
          canGoBack: signal(false),
          canGoForward: signal(true),
          back,
          forward,
        },
      },
      {
        provide: WorkspaceService,
        useValue: { vaultRoot: signal(opts.vault === false ? null : "/v"), reveal },
      },
      { provide: ShellService, useValue: { show } },
      { provide: VaultOpsService, useValue: { rename } },
      {
        provide: SettingsService,
        useValue: {
          propertiesDisplay,
          toolbarCommands,
        },
      },
    ],
  });
  TestBed.overrideComponent(ToolbarComponent, {
    set: {
      templateUrl: undefined,
      styleUrl: undefined,
      template: readFileSync("src/app/features/toolbar/toolbar.component.html", "utf8"),
    },
  });
  const registry = TestBed.inject(CommandRegistry);
  const execute = vi.spyOn(registry, "execute").mockReturnValue(true);
  const unavailable = signal(opts.unavailable ?? []);
  const bookmarked = signal(false);
  const active: Record<string, () => boolean> = {
    "bookmark-note": bookmarked,
    "toggle-terminal": terminalOpen,
  };
  for (const id of [...DEFAULT_TOOLBAR_COMMANDS, ...TOOLBAR_MENU.flat()]) {
    const command: Command = {
      id,
      group: "File",
      title: TITLES[id] ?? id,
      icon: "M4 4h16",
      active: active[id],
      when: () => !unavailable().includes(id),
      run: () => undefined,
    };
    registry.register(command);
  }
  const fixture = TestBed.createComponent(ToolbarComponent);
  fixture.detectChanges();
  const el = fixture.nativeElement as HTMLElement;
  const modeButton = (label: string) =>
    [...el.querySelectorAll<HTMLButtonElement>(".modes button")].find(
      (b) => b.getAttribute("aria-label") === label,
    )!;
  return {
    fixture,
    modeButton,
    execute,
    editing,
    blocked,
    mode,
    propertiesDisplay,
    el,
    back,
    forward,
    show,
    reveal,
    rename,
    terminalAvailable,
    terminalOpen,
    start,
    unavailable,
    bookmarked,
    toolbarCommands,
  };
}

const TITLES: Record<string, string> = {
  "new-note": "New note",
  "daily-note": "Open today's daily note",
  "bookmark-note": "Bookmark the note (or remove it)",
  "toggle-terminal": "Toggle terminal",
};

const KEYS: Record<string, string[]> = {
  "new-note": ["Ctrl", "N"],
  "new-folder": ["Ctrl", "Shift", "N"],
  "toggle-editor": ["Ctrl", "E"],
};

describe("ToolbarComponent view mode", () => {
  beforeAll(() => {
    TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting());
  });

  it("offers the three modes and shows the mode of the active tab", () => {
    const { el, modeButton, mode, fixture } = render({ path: "/n.md", editing: true });
    expect(
      [...el.querySelectorAll(".modes button")].map((b) => b.getAttribute("aria-label")),
    ).toEqual(["Live preview", "Source", "Reading"]);
    expect(modeButton("Live preview").getAttribute("aria-pressed")).toBe("true");
    expect(modeButton("Source").getAttribute("aria-pressed")).toBe("false");
    mode.set("reading");
    fixture.detectChanges();
    expect(modeButton("Reading").getAttribute("aria-pressed")).toBe("true");
    expect(modeButton("Reading").classList.contains("hx-button-outlined")).toBe(true);
    expect(modeButton("Live preview").classList.contains("hx-button-text")).toBe(true);
    expect(el.querySelector("select")).toBeNull();
  });

  it("shows icons without text and names the shortcut of each mode", () => {
    const { el, modeButton } = render({ path: "/n.md", editing: true });
    for (const label of ["Live preview", "Source", "Reading"]) {
      expect(modeButton(label).textContent?.trim()).toBe("");
      expect(modeButton(label).querySelector("svg path")).not.toBeNull();
    }
    expect(el.querySelectorAll(".modes button")).toHaveLength(3);
  });

  it("runs the command of the clicked mode", () => {
    const { modeButton, execute } = render({ path: "/n.md", editing: true });
    modeButton("Source").click();
    modeButton("Reading").click();
    modeButton("Live preview").click();
    expect(execute.mock.calls.map((c) => c[0])).toEqual([
      "view-source",
      "view-reading",
      "view-live",
    ]);
  });

  it("is disabled without a note and while an external change blocks closing", () => {
    expect(render({ path: null, editing: false }).modeButton("Source").disabled).toBe(true);
    expect(
      render({ path: "/n.md", editing: true, blocked: true }).modeButton("Source").disabled,
    ).toBe(true);
    expect(render({ path: "/n.md", editing: true }).modeButton("Source").disabled).toBe(false);
  });

  it("toggles the properties in the document with a button, not a select", () => {
    const { el, execute, propertiesDisplay, fixture } = render({ path: "/n.md", editing: true });
    expect(el.querySelector("select.props")).toBeNull();
    const button = el.querySelector<HTMLButtonElement>("button.props")!;
    expect(button.getAttribute("aria-pressed")).toBe("true");
    button.click();
    expect(execute).toHaveBeenCalledWith("toggle-properties");
    propertiesDisplay.set("hidden");
    fixture.detectChanges();
    expect(button.getAttribute("aria-pressed")).toBe("false");
  });

  it("keeps the properties button disabled without a note", () => {
    const { el } = render({ path: null, editing: false });
    expect(el.querySelector<HTMLButtonElement>("button.props")!.disabled).toBe(true);
  });
});

describe("ToolbarComponent scripts", () => {
  it("tooltips only the cut-off name, not the labelled button", () => {
    const { fixture } = render({ path: "/n.md", editing: true, pinned: [script()] });
    const button = fixture.debugElement.query(By.css("button.script"));
    expect(button.injector.get(HxTooltip, null)).toBeNull();
    const tip = fixture.debugElement.query(By.css("button.script .label")).injector.get(HxTooltip);
    expect(tip.text()).toBe("summarize");
    expect(tip.whenTruncated()).toBe(true);
  });

  it("has a button per pinned script that starts it", () => {
    const { el, start } = render({ path: "/n.md", editing: true, pinned: [script()] });
    const button = el.querySelector<HTMLButtonElement>("button.script")!;
    expect(button.getAttribute("aria-label")).toBe("Script: summarize");
    button.click();
    expect(start).toHaveBeenCalledWith(".agents/scripts/summarize.md");
  });

  it("has none without a pinned script", () => {
    const { el } = render({ path: "/n.md", editing: true });
    expect(el.querySelector("button.script")).toBeNull();
  });
});

describe("ToolbarComponent content", () => {
  const labels = (el: HTMLElement) =>
    [...el.querySelectorAll("button")].map(
      (b) => b.getAttribute("aria-label") ?? b.textContent?.trim(),
    );

  it("has back, forward, title, the modes, properties, the commands and the menu", () => {
    const { el } = render({ path: "/n.md", editing: false });
    expect(labels(el)).toEqual([
      "Back",
      "Forward",
      "n.md",
      "Live preview",
      "Source",
      "Reading",
      "Toggle properties in document",
      "New note",
      "Open today's daily note",
      "Bookmark the note (or remove it)",
      "More actions",
    ]);
    expect(el.querySelector(".note")?.textContent?.trim()).toBe("n.md");
    expect(el.querySelector("hx-app-toolbar")).not.toBeNull();
  });

  it("goes back and forward", () => {
    const { el, forward, back } = render({ path: "/n.md", editing: false });
    const [backButton, forwardButton] = [...el.querySelectorAll("button")];
    expect(backButton.disabled).toBe(true);
    forwardButton.click();
    expect(forward).toHaveBeenCalled();
    expect(back).not.toHaveBeenCalled();
  });
});

describe("ToolbarComponent breadcrumb", () => {
  const texts = (el: HTMLElement) =>
    [...el.querySelectorAll(".crumbs .crumb")].map((c) => c.textContent?.trim());

  it("shows the vault-relative path as segments", () => {
    const { el } = render({ path: "/v/backend/file-watching.md", editing: false });
    expect(texts(el)).toEqual(["backend", "file-watching.md"]);
  });

  it("shows the file name outside a vault", () => {
    const { el } = render({ path: "/x/backend/n.md", editing: false, vault: false });
    expect(texts(el)).toEqual(["n.md"]);
  });

  it("shortens a deep path in the middle and keeps the note name", () => {
    const { el } = render({ path: "/v/a/b/c/d/e/n.md", editing: false });
    expect(texts(el)).toEqual(["a", "…", "d", "e", "n.md"]);
  });

  it("reveals a folder in the file tree on click", async () => {
    const { el, show, reveal } = render({ path: "/v/a/b/n.md", editing: false });
    el.querySelectorAll<HTMLButtonElement>(".crumb.folder")[1].click();
    await Promise.resolve();
    expect(show).toHaveBeenCalledWith("files");
    expect(reveal).toHaveBeenCalledWith("/v/a/b/.");
  });

  it("renames the note from the last segment", async () => {
    const { el, fixture, rename } = render({ path: "/v/a/n.md", editing: false });
    el.querySelector<HTMLButtonElement>(".crumb.note")!.click();
    fixture.detectChanges();
    const input = el.querySelector<HTMLInputElement>("input.rename")!;
    expect(input.value).toBe("n.md");
    input.value = "new.md";
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter" }));
    await Promise.resolve();
    fixture.detectChanges();
    expect(rename).toHaveBeenCalledWith("/v/a/n.md", "new.md");
    expect(el.querySelector("input.rename")).toBeNull();
  });

  it("does not rename on Escape or an unchanged name", () => {
    const { el, fixture, rename } = render({ path: "/v/a/n.md", editing: false });
    el.querySelector<HTMLButtonElement>(".crumb.note")!.click();
    fixture.detectChanges();
    el.querySelector<HTMLInputElement>("input.rename")!.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape" }),
    );
    fixture.detectChanges();
    expect(el.querySelector("input.rename")).toBeNull();
    el.querySelector<HTMLButtonElement>(".crumb.note")!.click();
    fixture.detectChanges();
    el.querySelector<HTMLInputElement>("input.rename")!.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Enter" }),
    );
    expect(rename).not.toHaveBeenCalled();
  });
});

describe("ToolbarComponent terminal toggle", () => {
  const button = (el: HTMLElement) =>
    el.querySelector<HTMLButtonElement>('button[aria-label="Toggle terminal"]');

  it("shows the open state and runs the command", () => {
    const r = render({ path: null, editing: false, terminal: true });
    expect(button(r.el)!.getAttribute("aria-pressed")).toBe("false");
    expect(button(r.el)!.disabled).toBe(false);
    expect(button(r.el)!.getAttribute("aria-keyshortcuts")).toBe("Control+`");
    expect(button(r.el)!.querySelector("svg")!.getAttribute("aria-hidden")).toBe("true");
    button(r.el)!.click();
    expect(r.execute).toHaveBeenCalledWith("toggle-terminal");
    r.terminalOpen.set(true);
    r.fixture.detectChanges();
    expect(button(r.el)!.getAttribute("aria-pressed")).toBe("true");
  });

  it("is absent while the terminal is not available", () => {
    const r = render({ path: "/n.md", editing: true });
    expect(button(r.el)).toBeNull();
    r.terminalAvailable.set(true);
    r.fixture.detectChanges();
    expect(button(r.el)).not.toBeNull();
  });
});

describe("ToolbarComponent command buttons", () => {
  const button = (el: HTMLElement, name: string) =>
    el.querySelector<HTMLButtonElement>(`button[aria-label="${name}"]`)!;

  it("takes the name, the tooltip and the shortcut from the command and runs it", () => {
    const { fixture, execute, el } = render({ path: "/n.md", editing: true });
    const newNote = button(el, "New note");
    const tip = fixture.debugElement
      .query(By.css('button[aria-label="New note"]'))
      .injector.get(HxTooltip);
    expect(tip.text()).toBe("New note");
    expect(tip.shortcut()).toEqual(["Ctrl", "N"]);
    expect(newNote.getAttribute("aria-pressed")).toBeNull();
    expect(newNote.querySelector("svg path")!.getAttribute("d")).toBe("M4 4h16");
    newNote.click();
    expect(execute).toHaveBeenCalledWith("new-note");
  });

  it("disables a button whose command is not available now", () => {
    const r = render({ path: null, editing: false, unavailable: ["bookmark-note"] });
    const star = button(r.el, "Bookmark the note (or remove it)");
    expect(star.disabled).toBe(true);
    expect(button(r.el, "New note").disabled).toBe(false);
    r.unavailable.set([]);
    r.fixture.detectChanges();
    expect(star.disabled).toBe(false);
  });

  it("presses and marks the star of a bookmarked note", () => {
    const r = render({ path: "/n.md", editing: true });
    const star = button(r.el, "Bookmark the note (or remove it)");
    expect(star.getAttribute("aria-pressed")).toBe("false");
    expect(star.classList.contains("bookmark-toggle")).toBe(true);
    star.click();
    expect(r.execute).toHaveBeenCalledWith("bookmark-note");
    r.bookmarked.set(true);
    r.fixture.detectChanges();
    expect(star.getAttribute("aria-pressed")).toBe("true");
  });
});

describe("ToolbarComponent more actions menu", () => {
  const more = (el: HTMLElement) =>
    el.querySelector<HTMLButtonElement>('button[aria-label="More actions"]')!;
  const menu = () => document.querySelector<HTMLElement>('[role="menu"]');
  const items = () => [...menu()!.querySelectorAll<HTMLElement>('[role="menuitem"]')];

  async function open(r: ReturnType<typeof render>) {
    document.body.appendChild(r.el);
    more(r.el).click();
    r.fixture.detectChanges();
    await r.fixture.whenStable();
  }

  it("lists the groups with separators and disables what is not available", async () => {
    const r = render({ path: "/n.md", editing: true, unavailable: ["note-history"] });
    expect(more(r.el).getAttribute("aria-haspopup")).toBe("menu");
    await open(r);
    expect(more(r.el).getAttribute("aria-expanded")).toBe("true");
    expect(items().map((i) => i.textContent?.trim())).toEqual(TOOLBAR_MENU.flat());
    expect(menu()!.querySelectorAll('[role="separator"]')).toHaveLength(TOOLBAR_MENU.length - 1);
    const history = items().find((i) => i.textContent?.trim() === "note-history")!;
    expect(history.getAttribute("aria-disabled")).toBe("true");
    items()[0].click();
    expect(r.execute).toHaveBeenCalledWith("new-link");
    r.fixture.destroy();
    r.el.remove();
  });

  it("closes on Escape and returns the focus to the button", async () => {
    const r = render({ path: "/n.md", editing: true });
    await open(r);
    items()[0].dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    r.fixture.detectChanges();
    expect(menu()).toBeNull();
    expect(document.activeElement).toBe(more(r.el));
    r.fixture.destroy();
    r.el.remove();
  });
});

describe("ToolbarComponent chosen buttons (#1213)", () => {
  const labels = (el: HTMLElement) =>
    [...el.querySelectorAll("button.command")].map((b) => b.getAttribute("aria-label"));

  it("follows the setting at once, in its order", () => {
    const { el, fixture, toolbarCommands } = render({ path: "/n.md", editing: true });
    toolbarCommands.set(["print", "new-note"]);
    fixture.detectChanges();
    expect(labels(el)).toEqual(["print", "New note"]);
  });

  it("leaves out an id without a command and shows a duplicate once", () => {
    const { el, fixture, toolbarCommands } = render({ path: "/n.md", editing: true });
    toolbarCommands.set(["plugin:gone", "new-note", "", "new-note"]);
    fixture.detectChanges();
    expect(labels(el)).toEqual(["New note"]);
  });

  it("leaves out a command without an icon", () => {
    const { el, fixture, toolbarCommands } = render({ path: "/n.md", editing: true });
    TestBed.inject(CommandRegistry).register({
      id: "plain",
      group: "File",
      title: "Plain",
      run: () => undefined,
    });
    toolbarCommands.set(["plain", "new-note"]);
    fixture.detectChanges();
    expect(labels(el)).toEqual(["New note"]);
  });

  it("shows no command button for an empty list and keeps the menu", () => {
    const { el, fixture, toolbarCommands } = render({ path: "/n.md", editing: true });
    toolbarCommands.set([]);
    fixture.detectChanges();
    expect(labels(el)).toEqual([]);
    expect(el.querySelector("button.more")).not.toBeNull();
  });
});

describe("ToolbarComponent narrow window (#1214)", () => {
  // jsdom has no layout: the bar has `barWidth`, back and forward 60, every end control 30, the rest 0.
  // The end holds modes, properties and "…" (90), so (barWidth - 150) / 30 command buttons fit.
  let barWidth = 0;
  let resize: () => void = () => undefined;

  beforeEach(() => {
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(callback: () => void) {
          resize = callback;
        }
        observe(): void {}
        disconnect(): void {}
      },
    );
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (
      this: Element,
    ) {
      let width = 0;
      if (this.tagName === "HX-APP-TOOLBAR") width = barWidth;
      else if (this.classList.contains("hx-app-toolbar-start")) width = 60;
      else if (this.parentElement?.classList.contains("hx-app-toolbar-end")) width = 30;
      return { width } as DOMRect;
    });
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  const labels = (el: HTMLElement) =>
    [...el.querySelectorAll("button.command")].map((b) => b.getAttribute("aria-label"));

  async function narrow(width: number) {
    barWidth = 1000;
    const r = render({ path: "/n.md", editing: true, unavailable: ["daily-note"] });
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
    const r = await narrow(240);
    expect(labels(r.el)).toEqual(all);
    await r.to(239);
    expect(labels(r.el)).toEqual(all.slice(0, 2));
    await r.to(240);
    expect(labels(r.el)).toEqual(all);
    await r.to(150);
    expect(labels(r.el)).toEqual([]);
    for (const fixed of [".modes", "button.props", "button.more", ".crumbs"]) {
      expect(r.el.querySelector(fixed), fixed).not.toBeNull();
    }
    r.fixture.destroy();
    r.el.remove();
  });

  it("lists the buttons that left first in the menu, in order, and runs them", async () => {
    const r = await narrow(180);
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
    const r = await narrow(240);
    const button = (name: string) =>
      r.el.querySelector<HTMLButtonElement>(`button[aria-label="${name}"]`)!;
    button("New note").focus();
    await r.to(180);
    expect(document.activeElement).toBe(button("New note"));
    await r.to(240);
    button("Bookmark the note (or remove it)").focus();
    await r.to(180);
    expect(document.activeElement).toBe(button("More actions"));
    r.fixture.destroy();
    r.el.remove();
  });
});
