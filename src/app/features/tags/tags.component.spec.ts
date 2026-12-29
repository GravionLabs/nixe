// @vitest-environment jsdom
import "@angular/compiler";
import { signal } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import type { IndexStatus, TagTreeRow } from "../../core/file/backend";
import { GitService } from "../../core/git/git.service";
import { IndexService } from "../../core/index/index.service";
import { SearchService } from "../../core/index/search.service";
import { ShellService } from "../../core/shell/shell.service";
import { TagRenameService } from "../../core/tags/tag-rename.service";
import { TagsService } from "../../core/tags/tags.service";
import { WorkspaceService } from "../../core/workspace/workspace.service";
import { LONG_PRESS_MS } from "../sidebar/long-press";
import { TagRenameDialogComponent } from "./tag-rename-dialog.component";
import { TagsComponent } from "./tags.component";
import { fakeBackend } from "../../../testing/fake-backend";
import type { FakeBackend } from "../../../testing/fake-backend";

const ROWS: TagTreeRow[] = [
  { tag: "home", count: 1, total: 1 },
  { tag: "work", count: 0, total: 3 },
  { tag: "work/next", count: 3, total: 3 },
];

const status = (state: IndexStatus["state"]): IndexStatus => ({
  state,
  done: 0,
  total: 0,
  notes: 0,
  error: null,
});

const indexStatus = signal(status("ready"));
const revision = signal(0);
const query = signal("");
const vaultRoot = signal("/v");
const rename = vi.fn();
const setQuery = vi.fn(async (_query: string) => undefined);
let fake: FakeBackend;

beforeAll(() => {
  TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting());
});

beforeEach(() => {
  localStorage.clear();
  document.body.replaceChildren();
  indexStatus.set(status("ready"));
  revision.set(0);
  query.set("");
  vaultRoot.set("/v");
  rename.mockReset().mockResolvedValue(null);
  setQuery.mockClear();
  fake = fakeBackend({ tagTree: async () => structuredClone(ROWS) });
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({
    providers: [
      { provide: WorkspaceService, useValue: { vaultRoot } },
      { provide: IndexService, useValue: { status: indexStatus, revision } },
      { provide: SearchService, useValue: { query, setQuery, remember: vi.fn() } },
      { provide: ShellService, useValue: { show: vi.fn() } },
      { provide: GitService, useValue: { status: signal({}) } },
      { provide: TagRenameService, useValue: { busy: signal(false), rename } },
    ],
  });
});

async function create() {
  TestBed.overrideComponent(TagsComponent, { set: { styleUrls: [] } });
  TestBed.overrideComponent(TagRenameDialogComponent, { set: { styleUrl: undefined } });
  const fixture = TestBed.createComponent(TagsComponent);
  document.body.append(fixture.nativeElement);
  const settle = async () => {
    fixture.detectChanges();
    // The answers of the fake backend are resolved promises: stable once they ran.
    await fixture.whenStable();
    await Promise.resolve();
    fixture.detectChanges();
  };
  await settle();
  const element = fixture.nativeElement as HTMLElement;
  const all = <T extends Element = HTMLElement>(selector: string) => [
    ...element.querySelectorAll<T & Element>(selector),
  ];
  const names = () => all("button.tag .hx-list-row-label").map((e) => e.textContent!.trim());
  const row = (name: string) =>
    all<HTMLButtonElement>("button.tag")[names().indexOf(name)] as HTMLButtonElement;
  const press = async (name: string, key: string, init: KeyboardEventInit = {}) => {
    const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init });
    row(name).dispatchEvent(event);
    await settle();
    return event;
  };
  const focused = () => document.activeElement?.querySelector(".hx-list-row-label")?.textContent;
  return { fixture, element, settle, all, names, row, press, focused };
}

describe("TagsComponent", () => {
  it("shows the tags folded with their numbers", async () => {
    const view = await create();
    expect(view.names()).toEqual(["home", "work"]);
    expect(view.row("home").getAttribute("aria-label")).toBe("home, 1 note");
    expect(view.row("work").getAttribute("title")).toBe("work, 3 notes, 0 with this tag itself");
    expect(view.row("work").querySelector(".total")!.textContent).toBe("3");
    const items = view.all('[role="treeitem"]');
    expect(items.map((e) => e.getAttribute("aria-level"))).toEqual(["1", "1"]);
    expect(items.map((e) => e.getAttribute("aria-expanded"))).toEqual([null, "false"]);
  });

  it("unfolds and folds with its button", async () => {
    const view = await create();
    view.all("button.fold")[0]!.click();
    await view.settle();
    expect(view.names()).toEqual(["home", "work", "next"]);
    expect(view.row("next").getAttribute("aria-label")).toBe("work/next, 3 notes");
    expect(view.all('[role="treeitem"]')[2]!.getAttribute("aria-level")).toBe("2");
    view.all("button.fold")[0]!.click();
    await view.settle();
    expect(view.names()).toEqual(["home", "work"]);
  });

  it("searches on a click, and adds to the query with Ctrl or Cmd", async () => {
    const view = await create();
    view.row("home").click();
    expect(setQuery).toHaveBeenLastCalledWith("tag:#home");
    query.set("bread");
    for (const modifier of [{ ctrlKey: true }, { metaKey: true }]) {
      view.row("home").dispatchEvent(new MouseEvent("click", { bubbles: true, ...modifier }));
      expect(setQuery).toHaveBeenLastCalledWith("bread tag:#home");
    }
  });

  it("adds with Ctrl+Enter and leaves a plain Enter to the button", async () => {
    const view = await create();
    query.set("bread");
    expect((await view.press("home", "Enter")).defaultPrevented).toBe(false);
    expect(setQuery).not.toHaveBeenCalled();
    expect((await view.press("home", "Enter", { ctrlKey: true })).defaultPrevented).toBe(true);
    expect(setQuery).toHaveBeenCalledWith("bread tag:#home");
  });

  it("unfolds, folds and moves with the arrow keys", async () => {
    const view = await create();
    view.row("home").focus();
    await view.press("home", "ArrowDown");
    expect(view.focused()).toBe("work");
    await view.press("work", "ArrowRight");
    expect(view.names()).toEqual(["home", "work", "next"]);
    await view.press("work", "ArrowRight");
    expect(view.focused()).toBe("next");
    await view.press("next", "ArrowLeft");
    expect(view.focused()).toBe("work");
    await view.press("work", "ArrowLeft");
    expect(view.names()).toEqual(["home", "work"]);
    await view.press("work", "ArrowUp");
    expect(view.focused()).toBe("home");
    await view.press("home", "ArrowUp");
    expect(view.focused()).toBe("home");
  });

  const type = async (view: Awaited<ReturnType<typeof create>>, text: string) => {
    const field = view.element.querySelector<HTMLInputElement>("input.text-filter")!;
    field.value = text;
    field.dispatchEvent(new Event("input"));
    await view.settle();
    return field;
  };

  it("filters while typing, with the parents open, and folds as before afterwards", async () => {
    const view = await create();
    await type(view, "#NE");
    expect(view.names()).toEqual(["work", "next"]);
    expect(view.all('[role="treeitem"]')[0]!.getAttribute("aria-expanded")).toBe("true");
    view.row("work").focus();
    await view.press("work", "ArrowLeft");
    await view.press("work", "ArrowRight");
    expect(view.focused()).toBe("next");
    view.row("next").click();
    expect(setQuery).toHaveBeenLastCalledWith("tag:#work/next");
    await type(view, "");
    expect(view.names()).toEqual(["home", "work"]);
  });

  it("says when no tag matches", async () => {
    const view = await create();
    await type(view, "zzz");
    expect(view.names()).toEqual([]);
    expect(view.element.querySelector(".no-match")!.textContent).toContain("No tags match");
    expect(view.element.querySelector(".empty")).toBeNull();
  });

  it("empties the field with Escape and goes to the first row with Down", async () => {
    const view = await create();
    const field = await type(view, "work");
    const press = async (key: string) => {
      const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true });
      field.dispatchEvent(event);
      await view.settle();
      return event.defaultPrevented;
    };
    expect(await press("ArrowDown")).toBe(true);
    expect(view.focused()).toBe("work");
    expect(await press("Escape")).toBe(true);
    expect(field.value).toBe("");
    expect(view.names()).toEqual(["home", "work"]);
    expect(await press("Escape")).toBe(false);
  });

  it("orders by the chosen control", async () => {
    const view = await create();
    const choice = view
      .all<HTMLElement>(".sort button")
      .find((button) => button.textContent!.trim() === "Count")!;
    choice.click();
    await view.settle();
    expect(view.names()).toEqual(["work", "home"]);
  });

  it("shows placeholders, the empty state and an error with Retry", async () => {
    indexStatus.set(status("scanning"));
    const view = await create();
    expect(view.all("hx-skeleton").length).toBeGreaterThan(0);

    fake.answer({ tagTree: async () => [] });
    indexStatus.set(status("ready"));
    await view.settle();
    expect(view.element.querySelector(".empty")!.textContent).toContain("No tags");

    fake.answer({ tagTree: () => Promise.reject(new Error("locked")) });
    revision.set(1);
    await view.settle();
    expect(view.element.querySelector("hx-message")).not.toBeNull();

    fake.answer({ tagTree: async () => structuredClone(ROWS) });
    view.element.querySelector<HTMLButtonElement>("button.retry")!.click();
    await view.settle();
    expect(view.names()).toEqual(["home", "work"]);
  });

  const entries = () =>
    [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].map((e) =>
      e.textContent!.trim(),
    );
  const choose = async (view: Awaited<ReturnType<typeof create>>, entry: string) => {
    [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')]
      .find((e) => e.textContent!.trim() === entry)!
      .click();
    await view.settle();
  };
  const nameField = () => document.querySelector<HTMLInputElement>('input[name="tag"]');

  it.each<[string, (row: HTMLElement) => void]>([
    [
      "a right click",
      (row) =>
        row.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true })),
    ],
    [
      "the menu key",
      (row) => row.dispatchEvent(new KeyboardEvent("keydown", { key: "ContextMenu" })),
    ],
    [
      "Shift+F10",
      (row) => row.dispatchEvent(new KeyboardEvent("keydown", { key: "F10", shiftKey: true })),
    ],
    [
      "the … button",
      (row) =>
        row
          .parentElement!.querySelector<HTMLElement>('[aria-label="Actions for tag work"]')!
          .click(),
    ],
  ])("opens the menu of a tag with %s", async (_, open) => {
    const view = await create();
    open(view.row("work"));
    await view.settle();
    expect(entries()).toEqual(["Rename…", "Add to search"]);
    await choose(view, "Rename…");
    // The action starts after the menu gave the focus back.
    await vi.waitFor(async () => {
      await view.settle();
      expect(nameField()?.value).toBe("work");
    });
  });

  it("opens the menu with a long press of a finger", async () => {
    const view = await create();
    vi.useFakeTimers();
    try {
      const init = { bubbles: true, pointerType: "touch", isPrimary: true };
      view.row("home").dispatchEvent(new PointerEvent("pointerdown", init));
      vi.advanceTimersByTime(LONG_PRESS_MS);
    } finally {
      vi.useRealTimers();
    }
    await view.settle();
    expect(entries()).toEqual(["Rename…", "Add to search"]);
    window.dispatchEvent(new PointerEvent("pointerdown"));
  });

  it("adds the tag to the search from the menu", async () => {
    const view = await create();
    query.set("bread");
    await view.press("home", "ContextMenu");
    await choose(view, "Add to search");
    await vi.waitFor(() => expect(setQuery).toHaveBeenLastCalledWith("bread tag:#home"));
  });

  it("leaves F10 alone and renames directly with F2", async () => {
    const view = await create();
    expect((await view.press("home", "F10")).defaultPrevented).toBe(false);
    expect((await view.press("home", "F2")).defaultPrevented).toBe(true);
    expect(entries()).toEqual([]);
    expect(nameField()!.value).toBe("home");
  });

  it("closes the dialog when another vault opens", async () => {
    const view = await create();
    await view.press("home", "F2");
    vaultRoot.set("/w");
    await view.settle();
    expect(nameField()).toBeNull();
  });

  /** Renames work to job; the index lists the new name with the next revision. */
  const renameWork = async (view: Awaited<ReturnType<typeof create>>) => {
    view.row("work").focus();
    await view.press("work", "ArrowRight");
    await view.press("work", "F2");
    rename.mockImplementation(async () => {
      TestBed.inject(TagsService).follow("work", "job");
      return null;
    });
    nameField()!.value = "job";
    nameField()!.dispatchEvent(new Event("input"));
    document.querySelector<HTMLElement>("button.rename")!.click();
    await view.settle();
    expect(rename).toHaveBeenCalledExactlyOnceWith("work", "job");
    expect(nameField()).toBeNull();
    return async () => {
      const renamed = ROWS.map((r) => ({ ...r, tag: r.tag.replace("work", "job") }));
      fake.answer({ tagTree: async () => renamed });
      revision.update((n) => n + 1);
      await view.settle();
    };
  };

  it("gives the renamed tag the focus once it shows, with its branch unfolded", async () => {
    const view = await create();
    const listed = await renameWork(view);
    expect(view.focused()).toBe("work");
    await listed();
    expect(view.names()).toEqual(["home", "job", "next"]);
    expect(view.focused()).toBe("job");
  });

  it("leaves the focus where the user went meanwhile", async () => {
    const view = await create();
    const listed = await renameWork(view);
    view.element.querySelector<HTMLElement>("input.text-filter")!.focus();
    await listed();
    expect(view.names()).toContain("job");
    expect(document.activeElement!.classList).toContain("text-filter");
  });
});
