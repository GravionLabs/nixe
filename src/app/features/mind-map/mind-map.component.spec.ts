// @vitest-environment jsdom
import "@angular/compiler";
import { readFileSync } from "node:fs";
import { signal } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { By } from "@angular/platform-browser";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn() }));

import { HxSelect } from "@gravionlabs/helix-ui";

import type { IndexStatus, MindMap, MindMapNode, MindMapStart } from "../../core/file/backend";
import { IndexService } from "../../core/index/index.service";
import { MindMapNoteService } from "../../core/mind-map/mind-map-note.service";
import { MindMapService } from "../../core/mind-map/mind-map.service";
import { CURRENT_TAB, TabsService } from "../../core/tabs/tabs.service";
import { WorkspaceService } from "../../core/workspace/workspace.service";
import { WorkspacesService } from "../../core/workspace/workspaces.service";
import { MindMapComponent } from "./mind-map.component";

const node = (
  kind: MindMapNode["kind"],
  label: string,
  rootPath: string | null,
  path: string | null,
  children: MindMapNode[] = [],
): MindMapNode => ({
  kind,
  label,
  rootPath,
  path,
  heading: kind === "heading" ? label : null,
  children,
});

/** A search with a note of the first root and one with a heading in the second. */
const tree = (): MindMap => ({
  truncated: false,
  root: node("topic", "tag:#x", null, null, [
    node("note", "One", "/v", "one.md"),
    node("note", "Two", "/w", "d/two.md", [node("heading", "Part", "/w", "d/two.md")]),
  ]),
});

const status = signal<IndexStatus>({ state: "ready" } as IndexStatus);
const openInNewTab = vi.fn(async () => undefined);
const save = vi.fn(async () => undefined);
const roots = [
  { path: "/v", name: "v" },
  { path: "/w", name: "w" },
];

async function settle(fixture: { detectChanges(): void; whenStable(): Promise<unknown> }) {
  for (let i = 0; i < 3; i++) {
    fixture.detectChanges();
    await fixture.whenStable();
  }
}

async function render(start: MindMapStart = { query: "tag:#x" }) {
  const tab = { mindMap: signal(start) };
  TestBed.configureTestingModule({
    providers: [
      { provide: CURRENT_TAB, useValue: tab },
      { provide: MindMapNoteService, useValue: { save } },
      { provide: TabsService, useValue: { openInNewTab, notice: signal(null) } },
      { provide: IndexService, useValue: { status, revision: signal(0) } },
      { provide: WorkspaceService, useValue: { vaultRoot: signal("/v") } },
      {
        provide: WorkspacesService,
        useValue: {
          searchRoots: signal(roots),
          indexRevision: signal(0),
          rootName: () => "v",
        },
      },
    ],
  });
  TestBed.overrideComponent(MindMapComponent, {
    set: {
      templateUrl: undefined,
      styleUrl: undefined,
      template: readFileSync("src/app/features/mind-map/mind-map.component.html", "utf8"),
    },
  });
  const fixture = TestBed.createComponent(MindMapComponent);
  await settle(fixture);
  const el: HTMLElement = fixture.nativeElement;
  const items = () => Array.from(el.querySelectorAll<SVGGElement>('[role="treeitem"]'));
  const item = (label: string) => items().find((i) => i.getAttribute("aria-label") === label)!;
  const press = async (label: string, key: string) => {
    item(label).dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));
    await settle(fixture);
  };
  const click = async (target: Element) => {
    target.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await settle(fixture);
  };
  const depth = async (value: number) => {
    fixture.debugElement.query(By.css(".depth")).injector.get(HxSelect).value.set(value);
    await settle(fixture);
  };
  const command = async () => {
    TestBed.inject(MindMapService)
      .saveRequestsOf(tab)
      .update((n) => n + 1);
    await settle(fixture);
  };
  return { fixture, el, items, item, press, click, depth, command };
}

describe("MindMapComponent", () => {
  beforeAll(() => {
    TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting());
  });

  beforeEach(() => {
    TestBed.resetTestingModule();
    status.set({ state: "ready" } as IndexStatus);
    openInNewTab.mockClear();
    save.mockClear();
    invoke.mockReset();
    invoke.mockImplementation(async () => tree());
  });

  it("reads the tree of its start with depth 2 and again with another depth", async () => {
    const view = await render();
    expect(invoke).toHaveBeenLastCalledWith("mind_map", {
      roots,
      start: { query: "tag:#x" },
      depth: 2,
    });
    expect(view.items().map((i) => i.getAttribute("aria-label"))).toEqual([
      "tag:#x",
      "One",
      "Two",
      "Part",
    ]);
    await view.depth(4);
    expect(invoke).toHaveBeenLastCalledWith("mind_map", {
      roots,
      start: { query: "tag:#x" },
      depth: 4,
    });
  });

  it("keeps the newest answer when an older one comes later", async () => {
    const view = await render();
    const answers: ((map: MindMap) => void)[] = [];
    invoke.mockImplementation(() => new Promise((resolve) => answers.push(resolve)));
    await view.depth(3);
    await view.depth(4);
    const named = (label: string): MindMap => ({
      truncated: false,
      root: node("topic", label, null, null, [node("note", "n", "/v", "n.md")]),
    });
    answers[1]!(named("newest"));
    answers[0]!(named("older"));
    await settle(view.fixture);
    expect(view.items()[0]!.getAttribute("aria-label")).toBe("newest");
  });

  it("opens a note and a heading of the second root with a click and with Enter", async () => {
    const view = await render();
    await view.click(view.item("Two"));
    expect(openInNewTab).toHaveBeenLastCalledWith("/w/d/two.md", { anchor: null });
    await view.click(view.item("Part"));
    expect(openInNewTab).toHaveBeenLastCalledWith("/w/d/two.md", { anchor: "Part" });
    openInNewTab.mockClear();
    await view.press("Two", "Enter");
    expect(openInNewTab).toHaveBeenLastCalledWith("/w/d/two.md", { anchor: null });
    await view.press("Part", "Enter");
    expect(openInNewTab).toHaveBeenLastCalledWith("/w/d/two.md", { anchor: "Part" });
    expect(openInNewTab).toHaveBeenCalledTimes(2);
  });

  it("walks the tree with the arrow keys and folds and unfolds a branch", async () => {
    const view = await render();
    document.body.append(view.el);
    expect(view.items().map((i) => i.getAttribute("tabindex"))).toEqual(["0", "-1", "-1", "-1"]);
    await view.press("tag:#x", "ArrowDown");
    expect(document.activeElement).toBe(view.item("One"));
    await view.press("Two", "ArrowLeft");
    expect(view.item("Two").getAttribute("aria-expanded")).toBe("false");
    expect(view.item("Part")).toBeUndefined();
    await view.press("Two", "ArrowRight");
    await view.press("Two", "ArrowRight");
    expect(document.activeElement).toBe(view.item("Part"));
    await view.press("Part", "ArrowLeft");
    expect(document.activeElement).toBe(view.item("Two"));
    await view.click(view.item("Two").querySelector(".fold")!);
    expect(view.item("Part")).toBeUndefined();
    expect(openInNewTab).not.toHaveBeenCalled();
    view.el.remove();
  });

  it("shows a label with HTML as plain text", async () => {
    const label = "<img src=x>";
    invoke.mockImplementation(async () => ({
      truncated: false,
      root: node("topic", "t", null, null, [node("note", label, "/v", "a.md")]),
    }));
    const view = await render();
    expect(view.el.querySelector("img")).toBeNull();
    expect(view.item(label).querySelector("text")!.textContent!.trim()).toBe(label);
  });

  it("gives only a cut label a tooltip with the whole label", async () => {
    const long = "A label that is much longer than a node can show";
    const wide = "WWWWWWWWWWWWWWWWWWWW";
    invoke.mockImplementation(async () => ({
      truncated: false,
      root: node("topic", "t", null, null, [
        node("note", long, "/v", "a.md"),
        node("note", wide, "/v", "b.md"),
      ]),
    }));
    const view = await render();
    const title = (label: string) => view.item(label).querySelector("title")?.textContent;
    const hover = async (label: string, width: number) => {
      Object.assign(view.item(label).querySelector("text")!, {
        getComputedTextLength: () => width,
      });
      view.item(label).dispatchEvent(new MouseEvent("pointerenter"));
      await settle(view.fixture);
    };
    expect(title(long)).toBe(long);
    expect(title("t")).toBeUndefined();
    expect(title(wide)).toBeUndefined();
    await hover(wide, 240);
    expect(title(wide)).toBe(wide);
    await hover("t", 10);
    expect(title("t")).toBeUndefined();
  });

  it("gives the fold mark a target of the minimum size and limits the width of a text", async () => {
    const view = await render();
    const hit = view.item("Two").querySelector(".fold .hit")!;
    await view.click(hit);
    expect(view.item("Part")).toBeUndefined();
    // jsdom does no layout: the sizes are checked in the styles.
    const css = readFileSync("src/app/features/mind-map/mind-map.component.css", "utf8");
    expect(css).toMatch(/\.fold \.hit \{\s+r: calc\(var\(--h-target-size-min\) \/ 2\);/);
    expect(css).toMatch(/\.status p \{\s+max-inline-size: var\(--h-measure-text\);/);
  });

  it("saves the whole tree as a note, a folded branch included", async () => {
    const view = await render();
    await view.press("Two", "ArrowLeft");
    await view.click(view.el.querySelector(".save")!);
    expect(save).toHaveBeenCalledWith("tag:#x", tree().root);
    expect(view.items()).toHaveLength(3);
  });

  it("saves when the command asks for it", async () => {
    const view = await render();
    expect(save).not.toHaveBeenCalled();
    await view.command();
    expect(save).toHaveBeenCalledExactlyOnceWith("tag:#x", tree().root);
  });

  it("saves nothing on request while there is no tree", async () => {
    status.set({ state: "indexing" } as IndexStatus);
    const view = await render();
    await view.command();
    expect(save).not.toHaveBeenCalled();
  });

  it("says that a tree is cut", async () => {
    invoke.mockImplementation(async () => ({ ...tree(), truncated: true }));
    const view = await render();
    expect(view.el.textContent).toContain("This mind map is cut");
  });

  it("shows that it is loading while the index is built", async () => {
    status.set({ state: "indexing" } as IndexStatus);
    const view = await render();
    expect(view.el.textContent).toContain("Reading the mind map");
    expect(invoke).not.toHaveBeenCalled();
  });

  it.each([
    [{ query: "none" }, "No note matches this search"],
    [{ note: { root: "/v", path: "a.md" } }, "no headings and no linked notes"],
  ])("says that there is no result for %o", async (start, text) => {
    invoke.mockImplementation(async () => ({
      truncated: false,
      root: node("topic", "t", null, null),
    }));
    const view = await render(start);
    expect(view.el.textContent).toContain(text);
  });

  it("says that the read failed and reads again on request", async () => {
    invoke.mockRejectedValueOnce("a.md: no such note");
    const view = await render();
    expect(view.el.textContent).toContain("The mind map could not be read.");
    await view.click(view.el.querySelector(".status button[hx-button]")!);
    expect(view.items()).toHaveLength(4);
  });
});
