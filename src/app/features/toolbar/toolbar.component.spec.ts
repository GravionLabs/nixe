// @vitest-environment jsdom
import "@angular/compiler";
import { readFileSync } from "node:fs";
import { TestBed } from "@angular/core/testing";
import { By } from "@angular/platform-browser";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { HxTooltip } from "@gravionlabs/helix-ui";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn() }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn() }));

import { CommandRegistry } from "../../core/commands/command-registry";
import { script } from "../../core/scripts/scripts.testing";
import { type ToolbarRenderOptions, renderToolbar } from "./toolbar.testing";
import { TOOLBAR_MENU } from "./toolbar-commands";

const TEMPLATE = readFileSync("src/app/features/toolbar/toolbar.component.html", "utf8");
const render = (opts: ToolbarRenderOptions) => renderToolbar(TEMPLATE, opts);

describe("ToolbarComponent view mode", () => {
  beforeAll(() => {
    TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting());
  });

  it("offers the three modes and shows the mode of the active tab", () => {
    const { el, modeButton, mode, fixture } = render({ path: "/n.md", editing: true });
    expect(
      [...el.querySelectorAll(".modes button")].map((b) => b.getAttribute("aria-label")),
    ).toEqual(["Live preview", "Reading", "Source"]);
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
      "Reading",
      "Source",
      "Toggle properties in document",
      "Bookmark the note (or remove it)",
      "New note",
      "Open today's daily note",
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

  it("parts the groups with a separator, after the view modes and where the setting puts one (#1553)", () => {
    const { el, fixture, toolbarCommands } = render({ path: "/n.md", editing: true });
    const end = () =>
      [...el.querySelector(".hx-app-toolbar-end")!.children].map((child) =>
        child.tagName === "HX-DIVIDER" ? "|" : child.getAttribute("aria-label"),
      );
    toolbarCommands.set(["|", "new-note", "|", "|", "print", "|"]);
    fixture.detectChanges();
    expect(end()).toEqual([
      "View mode",
      "|",
      "Toggle properties in document",
      "|",
      "New note",
      "|",
      "print",
      "More actions",
    ]);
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
