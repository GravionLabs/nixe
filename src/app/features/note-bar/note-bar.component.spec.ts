// @vitest-environment jsdom
import "@angular/compiler";
import { readFileSync } from "node:fs";
import { ViewChild } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn() }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn() }));

import { MobileDrawerService } from "../../core/shell/mobile-drawer.service";
import { NOTE_BAR_SPACE, noteBarSpace } from "../../core/shell/note-bar-space";
import { NoteSheetService } from "../note-sheet/note-sheet.service";
import { TabOverviewService } from "../tab-overview/tab-overview.service";
import { NoteBarComponent } from "./note-bar.component";
import { renderNoteBar, scroller } from "./note-bar.testing";

const dir = "src/app/features/note-bar";

// JIT without the Angular compiler plugin does not see signal queries; register them as the plugin would.
for (const name of ["zoomPopover", "moreMenu"])
  ViewChild(name, { isSignal: true } as ViewChild)(NoteBarComponent.prototype, name);

const template = readFileSync(`${dir}/note-bar.component.html`, "utf8");
const render = (options?: Parameters<typeof renderNoteBar>[1]) => renderNoteBar(template, options);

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

  it("opens the note sheet with the note button", () => {
    const r = render();
    const sheet = TestBed.inject(NoteSheetService);
    expect(r.q(".note").getAttribute("aria-expanded")).toBe("false");
    r.click(".note");
    expect(sheet.visible()).toBe(true);
    expect(r.q(".note").getAttribute("aria-expanded")).toBe("true");
  });

  it.each([
    ["without a note", { path: null }],
    ["on a PDF tab", { view: "pdf" as const }],
  ])("has no note button %s", (_name, options) => {
    expect(render(options).el.querySelector(".note")).toBeNull();
  });

  it("gets the focus back on the note button when the sheet closes, and stays shown", async () => {
    const r = render();
    const box = scroller(r);
    const sheet = TestBed.inject(NoteSheetService);
    box.to(0);
    r.click(".note");
    (document.activeElement as HTMLElement).blur();
    // A heading of the sheet scrolls the note down.
    box.to(500);
    sheet.close();
    r.settle();
    await r.fixture.whenStable();
    expect(document.activeElement).toBe(r.q(".note"));
    box.to(900);
    expect(r.el.classList).not.toContain("away");
    // The reader touches the note again: a scroll down hides the bar as before.
    box.inner.dispatchEvent(new Event("touchstart", { bubbles: true }));
    box.to(1000);
    box.to(1200);
    expect(r.el.classList).toContain("away");
  });

  it("shows the number of open tabs of both panes and follows it (#1667)", () => {
    const r = render({ tabs: [3, 2] });
    expect(r.q(".tabs .tab-count").textContent!.trim()).toBe("5");
    expect(r.q(".tabs").getAttribute("aria-label")).toBe("Tabs, 5 open");
    expect(r.q(".tabs").getAttribute("hx-tooltip")).toBe("Tabs");
    r.panes.set([{ tabs: [undefined] }]);
    r.settle();
    expect(r.q(".tabs .tab-count").textContent!.trim()).toBe("1");
    expect(r.q(".tabs").getAttribute("aria-label")).toBe("Tabs, 1 open");
  });

  it("opens the tab overview with the tab count and gets the focus back when it closes (#1667)", async () => {
    const r = render({ tabs: [4] });
    const overview = TestBed.inject(TabOverviewService);
    expect(r.q(".tabs").getAttribute("aria-expanded")).toBe("false");
    r.click(".tabs");
    expect(overview.visible()).toBe(true);
    expect(r.q(".tabs").getAttribute("aria-expanded")).toBe("true");
    (document.activeElement as HTMLElement).blur();
    overview.close();
    r.settle();
    await r.fixture.whenStable();
    expect(document.activeElement).toBe(r.q(".tabs"));
  });

  it("hides on a scroll again once the focus left the bar after the sheet", () => {
    const r = render();
    const box = scroller(r);
    r.click(".note");
    TestBed.inject(NoteSheetService).close();
    r.settle();
    r.q(".note").focus();
    r.q(".note").blur();
    box.to(0);
    box.to(200);
    expect(r.el.classList).toContain("away");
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

  it("opens the command palette from the more menu (#1624)", () => {
    const r = render({ path: null });
    r.click(".more");
    r.menuItem("command-palette").click();
    r.settle();
    expect(r.ran).toEqual(["command-palette"]);
  });

  it.each([
    { editing: true, id: "find", refocused: false },
    { editing: false, id: "find", refocused: true },
    { editing: true, id: "bookmark-note", refocused: true },
  ])(
    "gives the focus back to its button after $id, editing $editing: $refocused (#1870)",
    ({ editing, id, refocused }) => {
      const r = render({ editing });
      r.click(".more");
      const focus = vi.spyOn(r.q(".more"), "focus");
      r.menuItem(id).click();
      r.settle();
      expect(r.ran).toEqual([id]);
      expect(focus).toHaveBeenCalledTimes(refocused ? 1 : 0);
      expect(document.querySelector('[role="menuitem"]')).toBeNull();
    },
  );

  it("holds the palette, forward, bookmark, find, rename and export in the more menu", () => {
    const r = render({ canGoForward: true });
    r.click(".more");
    const labels = [...document.querySelectorAll('[role="menuitem"]')].map((i) =>
      i.textContent!.trim(),
    );
    expect(labels).toEqual([
      "command-palette",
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
    // No gap between the buttons, view modes of 44px and no side padding when it is tight: all eight fit
    // into one row of a 360 px phone (#1667, #1858; measured in e2e/note-bar-phone.e2e.ts).
    expect(css).toContain("gap: var(--h-space-1) 0;");
    expect(css).toContain("inset-inline: 2px;");
    expect(css).toContain("clamp(0px, (100vw - 366px) / 2, var(--h-space-1))");
    expect(css).toMatch(/::ng-deep \.hx-select-button-option \{\s*padding-inline: 0;/);
    expect(css).toContain("env(safe-area-inset-bottom, 0px)");
  });

  it("gives the bar and the zoom popover 44px targets", () => {
    expect(readFileSync("src/styles.scss", "utf8")).toMatch(
      /:is\(app-note-bar, \.note-bar-zoom\) :is\(\.hx-button, \.hx-select-button-option\) \{\s*min-height: 44px;\s*min-width: 44px;/,
    );
  });

  describe("out of the way (#1405)", () => {
    const away = (r: ReturnType<typeof render>) => r.el.classList.contains("away");

    it("hides after more than 24px down and shows again on the way up", () => {
      const r = render();
      const s = scroller(r);
      s.to(100);
      s.to(110);
      s.to(124);
      expect(away(r)).toBe(false);
      s.to(125);
      expect(away(r)).toBe(true);
      expect(r.el.hasAttribute("inert")).toBe(true);
      s.to(120);
      expect(away(r)).toBe(false);
      expect(r.el.hasAttribute("inert")).toBe(false);
    });

    it("counts the way down afresh after a scroll up", () => {
      const r = render();
      const s = scroller(r);
      s.to(100);
      s.to(120);
      s.to(110);
      s.to(130);
      expect(away(r)).toBe(false);
    });

    it("shows at the end of the note", () => {
      const r = render();
      const s = scroller(r);
      s.to(0);
      s.to(1000);
      expect(away(r)).toBe(true);
      s.to(1400);
      expect(away(r)).toBe(false);
    });

    it("ignores a box that scrolls only sideways", () => {
      const r = render();
      const s = scroller(r);
      s.to(100);
      s.to(200);
      expect(away(r)).toBe(true);
      // A wide code block or table: nothing to scroll vertically, scrollTop stays 0.
      const wide = scroller(r, "pre", 600);
      wide.to(0);
      wide.to(0);
      expect(away(r)).toBe(true);
    });

    it("ignores the rubber band at the top and at the end", () => {
      const r = render();
      const s = scroller(r);
      s.to(0);
      for (const top of [-40, -80, -40, 0]) s.to(top);
      expect(away(r)).toBe(false);
      s.to(500);
      expect(away(r)).toBe(true);
      s.to(1400);
      for (const top of [1440, 1480, 1440, 1400]) s.to(top);
      expect(away(r)).toBe(false);
      // After the bounce at the end, scrolling up and down again counts from the end.
      s.to(1300);
      s.to(1320);
      expect(away(r)).toBe(false);
    });

    it("listens to the box of the region input instead of its parent", () => {
      const r = render();
      const note = document.createElement("main");
      const inner = document.createElement("div");
      note.append(inner);
      document.body.append(note);
      r.fixture.componentRef.setInput("region", note);
      // The region is read once, at the start.
      r.fixture.componentInstance.ngOnDestroy();
      r.fixture.componentInstance.ngOnInit();
      let scrollTop = 0;
      Object.defineProperty(inner, "clientHeight", { value: 600 });
      Object.defineProperty(inner, "scrollHeight", { value: 2000 });
      Object.defineProperty(inner, "scrollTop", { get: () => scrollTop });
      for (const top of [0, 100]) {
        scrollTop = top;
        inner.dispatchEvent(new Event("scroll"));
        r.settle();
      }
      expect(r.el.classList).toContain("away");
    });

    it("ignores a scroll outside the region of the note", () => {
      const r = render();
      const outside = document.createElement("div");
      document.body.append(outside);
      for (const top of [0, 500]) {
        outside.scrollTop = top;
        outside.dispatchEvent(new Event("scroll"));
      }
      r.settle();
      expect(away(r)).toBe(false);
    });

    it("shows on a tap on the reading view, not on one in the editor", () => {
      const r = render();
      const s = scroller(r, "app-editor");
      s.to(0);
      s.to(300);
      s.inner.click();
      r.settle();
      expect(away(r)).toBe(true);
      const viewer = scroller(r, "app-viewer");
      viewer.inner.click();
      r.settle();
      expect(away(r)).toBe(false);
    });

    it("shows when another note opens", () => {
      const r = render();
      const s = scroller(r);
      s.to(0);
      s.to(300);
      r.path.set("/vault/Other.md");
      r.settle();
      expect(away(r)).toBe(false);
    });

    it("hides while the keyboard is open", () => {
      const r = render();
      r.keyboardOpen.set(true);
      r.settle();
      expect(away(r)).toBe(true);
      r.keyboardOpen.set(false);
      r.settle();
      expect(away(r)).toBe(false);
    });

    it("stays while the zoom popover, the more menu, the rename dialog, the drawer or the tab overview is open", async () => {
      const r = render();
      const s = scroller(r);
      s.to(0);
      r.click(".zoom");
      s.to(300);
      expect(away(r)).toBe(false);
      r.click(".zoom");
      expect(away(r)).toBe(true);

      r.keyboardOpen.set(true);
      r.settle();
      await openRename(r);
      expect(away(r)).toBe(false);
      r.click(".cancel");
      expect(away(r)).toBe(true);

      const drawer = TestBed.inject(MobileDrawerService);
      drawer.open();
      r.settle();
      expect(away(r)).toBe(false);
      drawer.close();
      r.settle();
      expect(away(r)).toBe(true);

      const overview = TestBed.inject(TabOverviewService);
      overview.open();
      r.settle();
      expect(away(r)).toBe(false);
      overview.close();
      r.settle();
      expect(away(r)).toBe(true);
    });

    it("stays while the more menu is open", () => {
      const r = render();
      r.click(".more");
      r.keyboardOpen.set(true);
      r.settle();
      expect(away(r)).toBe(false);
    });

    it("slides away, and fades with reduced motion", () => {
      const css = readFileSync(`${dir}/note-bar.component.css`, "utf8");
      expect(css).toMatch(/:host\(\.away\) \{\s*transform: translateY/);
      const reduced = css.slice(css.indexOf("@media (prefers-reduced-motion: reduce)"));
      expect(reduced).toContain("transition: opacity var(--h-transition-duration)");
      expect(reduced).toMatch(/:host\(\.away\) \{\s*transform: none;\s*opacity: 0;/);
    });
  });

  it("asks for the safe areas with viewport-fit=cover", () => {
    expect(readFileSync("src/index.html", "utf8")).toContain("viewport-fit=cover");
  });
});
