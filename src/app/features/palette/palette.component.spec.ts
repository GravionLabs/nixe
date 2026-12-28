// @vitest-environment jsdom
import "@angular/compiler";
import { NO_ERRORS_SCHEMA, signal } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn() }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn() }));

import type { PaletteItem } from "../../core/commands/palette.service";
import { PaletteService } from "../../core/commands/palette.service";
import { ShortcutService } from "../../core/commands/shortcut.service";
import { KeyHintsComponent } from "./key-hints.component";
import { PaletteComponent } from "./palette.component";

const escape = (el: HTMLElement) =>
  el
    .querySelector("[role=dialog]")!
    .dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", keyCode: 27, bubbles: true }));

const vault: PaletteItem = { kind: "vault", path: "/home/u/notes" };

function render(items: PaletteItem[] = [vault], text = "") {
  const palette = {
    query: signal(text),
    searched: signal(text),
    text: signal(text),
    mode: signal(items.length ? "vaults" : "notes"),
    items: signal(items),
    selected: signal(0),
    notice: signal<string | null>(null),
    title: signal<string | null>(null),
    truncated: signal(false),
    current: () => items[0] ?? null,
    take: () => items[0] ?? null,
    setQuery: vi.fn(),
    move: vi.fn(),
    run: vi.fn().mockResolvedValue(undefined),
    close: vi.fn(),
  };
  TestBed.resetTestingModule();
  document.body.replaceChildren();
  TestBed.configureTestingModule({
    providers: [
      { provide: PaletteService, useValue: palette },
      { provide: ShortcutService, useValue: { keys: () => [] } },
    ],
  });
  TestBed.overrideComponent(PaletteComponent, { set: { styleUrl: undefined } });
  // The key hints have signal inputs, which JIT does not bind; they are not under test here.
  TestBed.overrideComponent(PaletteComponent, {
    remove: { imports: [KeyHintsComponent] },
    add: { schemas: [NO_ERRORS_SCHEMA] },
  });
  const fixture = TestBed.createComponent(PaletteComponent);
  fixture.detectChanges();
  // hx-dialog renders its content in the overlay, outside the host element.
  const el = document.body;
  const field = () => el.querySelector<HTMLInputElement>("input[role=combobox]")!;
  const enter = () =>
    field().dispatchEvent(
      new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }),
    );
  return { palette, el, field, enter, fixture };
}

describe("PaletteComponent", () => {
  beforeAll(() => TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting()));

  it("names the input after the title of a chooser (#1944)", () => {
    const { palette, field, fixture } = render();
    expect(field().getAttribute("aria-label")).toContain("Find a note");
    palette.title.set("Move a.md to…");
    fixture.detectChanges();
    expect(field().getAttribute("aria-label")).toBe("Move a.md to…");
    expect(field().placeholder).toBe("Move a.md to…");
  });

  it("has the focused search field as a Helix input", async () => {
    // jsdom has no layout, so the focus trap would take every element for invisible.
    const rects = vi
      .spyOn(Element.prototype, "getClientRects")
      .mockReturnValue([{}] as unknown as DOMRectList);
    const { field } = render();
    expect(field().classList).toContain("hx-input");
    await vi.waitFor(() => expect(document.activeElement).toBe(field()));
    rects.mockRestore();
  });

  it("names the selected option for screen readers", () => {
    const { palette, el, field, fixture } = render([vault, { kind: "vault", path: "/b" }]);
    const selected = () =>
      el.querySelector(`#${field().getAttribute("aria-activedescendant")}`)?.textContent;
    expect(selected()).toContain("notes");
    palette.selected.set(1);
    fixture.detectChanges();
    expect(selected()).toContain("/b");
  });

  it("names no option when nothing is listed", () => {
    expect(render([], "x").field().hasAttribute("aria-activedescendant")).toBe(false);
  });

  it("scrolls the selection into view and a changed query to the top", () => {
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;
    const { palette, el } = render([vault, { kind: "vault", path: "/b" }]);
    const list = el.querySelector<HTMLElement>("#palette-list")!;
    palette.selected.set(1);
    TestBed.tick();
    expect(scroll).toHaveBeenLastCalledWith({ block: "nearest" });
    expect(scroll.mock.contexts.at(-1)).toBe(list.querySelectorAll("[role=option]")[1]);
    list.scrollTop = 50;
    palette.searched.set("b");
    TestBed.tick();
    expect(list.scrollTop).toBe(0);
    list.scrollTop = 50;
    palette.selected.set(0);
    TestBed.tick();
    expect(list.scrollTop).toBe(0);
    delete (Element.prototype as Partial<Element>).scrollIntoView;
  });

  it("marks its overlay panel, by which the terminal panel knows the palette", () => {
    const { el } = render();
    expect(el.querySelector(".palette-panel [role=combobox]")).not.toBeNull();
  });

  it("runs the selected item with Enter, its primary action", () => {
    const { palette, enter } = render();
    enter();
    expect(palette.run).toHaveBeenCalledWith(vault, false);
  });

  it("runs a clicked row, a Helix button", () => {
    const { palette, el } = render();
    const row = el.querySelector<HTMLButtonElement>("li button")!;
    expect(row.classList).toContain("hx-button-text");
    row.click();
    expect(palette.run).toHaveBeenCalledWith(vault, false);
  });

  it("shows the Create note row under its heading, and counts no result for it", () => {
    const item: PaletteItem = { kind: "createNote", name: "New", section: "Notes" };
    const { palette, el, enter } = render([item], "New");
    expect(el.querySelector(".group")?.textContent).toBe("Notes");
    expect(el.querySelector("[role=option]")?.textContent).toContain("Create “New”");
    expect(el.querySelector("[role=status]")?.textContent).not.toContain("result");
    enter();
    el.querySelector<HTMLButtonElement>("li button")!.click();
    expect(palette.run).toHaveBeenCalledTimes(2);
  });

  it("saves a URL row with Enter and opens the dialog with Ctrl/Cmd+Enter", () => {
    const item: PaletteItem = { kind: "saveLink", url: "https://example.com/a" };
    const { palette, el, field } = render([item], "https://example.com/a");
    expect(el.textContent).toContain("Save as link");
    field().dispatchEvent(
      new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }),
    );
    expect(palette.run).toHaveBeenCalledWith(item, false);
    field().dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "Enter",
        ctrlKey: true,
        metaKey: true,
        bubbles: true,
        cancelable: true,
      }),
    );
    expect(palette.run).toHaveBeenLastCalledWith(item, true);
  });

  it("closes with Escape", async () => {
    const { palette, el, fixture } = render();
    escape(el);
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(palette.close).toHaveBeenCalled();
    });
  });

  it("has no footer: the list keeps its own layout", () => {
    expect(render().el.querySelector(".hx-dialog-footer button")).toBeNull();
  });

  describe("in the phone layout (#152)", () => {
    const list = (el: HTMLElement) => el.querySelector("#palette-list")!;
    function on(width: number, userAgent: string, check: () => void) {
      const widthSpy = vi.spyOn(window, "innerWidth", "get").mockReturnValue(width);
      const agentSpy = vi.spyOn(navigator, "userAgent", "get").mockReturnValue(userAgent);
      try {
        check();
      } finally {
        widthSpy.mockRestore();
        agentSpy.mockRestore();
      }
    }

    it("leaves room for the keyboard on an iPhone in landscape, wider than the breakpoint", () => {
      on(900, "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)", () =>
        expect(list(render().el).classList).toContain("mobile"),
      );
    });

    it("leaves room for the keyboard in a narrow window", () => {
      on(400, "Mozilla/5.0 (X11; Linux x86_64)", () =>
        expect(list(render().el).classList).toContain("mobile"),
      );
    });

    it("keeps the desktop list on a wide desktop window", () => {
      on(1200, "Mozilla/5.0 (X11; Linux x86_64)", () =>
        expect(list(render().el).classList).not.toContain("mobile"),
      );
    });
  });
});
