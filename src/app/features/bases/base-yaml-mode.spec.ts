// @vitest-environment jsdom
import "@angular/compiler";
import { TestBed } from "@angular/core/testing";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
  convertFileSrc: (path: string) => `asset://${path}`,
}));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn() }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn(), ask: vi.fn() }));
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: vi.fn() }));

import { invoke } from "@tauri-apps/api/core";
import { EditorView } from "@codemirror/view";
import { BaseSourceService } from "../../core/editor/base-source.service";
import { EditorService } from "../../core/editor/editor.service";
import { BaseComponent } from "./base.component";
import { fakeFile, initBaseTests, ONE_VIEW, render, settle } from "./base.testing";

const invokeMock = vi.mocked(invoke);

describe("BaseComponent YAML", () => {
  beforeAll(initBaseTests);
  const YAML = "views:\n  - type: table\n    name: All\n";

  // A tab that closes writes its YAML: it must close against the disk of its own test.
  // The calls of a test (the copy of a conflict) must not reach the checks of a later test.
  afterEach(() => {
    TestBed.resetTestingModule();
    invokeMock.mockClear();
  });

  /** A `.base` file on a disk; an unclosed `[` is invalid YAML. */
  const fakeDisk = () =>
    fakeFile(YAML, {
      views: (yaml) => {
        if (yaml.includes("[") && !yaml.includes("]"))
          throw "Invalid YAML: did not find expected node content";
        return ONE_VIEW;
      },
    });

  const toggle = (el: HTMLElement) => el.querySelector<HTMLButtonElement>(".source-toggle button")!;
  const editorOf = (el: HTMLElement) => {
    const content = el.querySelector<HTMLElement>("app-base-source .cm-content");
    return content ? EditorView.findFromDOM(content) : null;
  };
  const type = (view: EditorView, text: string) =>
    view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: text } });

  it("shows the YAML in an editor on the toggle and switches back to the view", async () => {
    fakeDisk();
    const view = render();
    await view.settle();
    expect(toggle(view.el).getAttribute("aria-pressed")).toBe("false");
    expect(editorOf(view.el)).toBeNull();

    toggle(view.el).click();
    await view.settle();
    const editor = editorOf(view.el)!;
    expect(editor.state.doc.toString()).toBe(YAML);
    expect(toggle(view.el).getAttribute("aria-pressed")).toBe("true");
    expect(view.el.querySelector("table")).toBeNull();
    expect(view.el.querySelector("hx-select-button")).toBeNull();

    toggle(view.el).click();
    await view.settle();
    expect(editorOf(view.el)).toBeNull();
    expect(view.cells()[0]![0]).toBe("Dune");
  });

  it("saves the typed YAML and the view shows it", async () => {
    const disk = fakeDisk();
    const view = render();
    await view.settle();
    toggle(view.el).click();
    await view.settle();

    const changed = `${YAML}  - type: cards\n`;
    type(editorOf(view.el)!, changed);
    toggle(view.el).click();
    await view.settle();

    expect(disk.text).toBe(changed);
    expect(invokeMock).toHaveBeenCalledWith(
      "base_query",
      expect.objectContaining({ source: changed }),
    );
  });

  it("marks an error of the typed YAML below the editor", async () => {
    fakeDisk();
    const view = render();
    await view.settle();
    toggle(view.el).click();
    await view.settle();

    type(editorOf(view.el)!, 'filters:\n  and:\n    - file.hasTags("a")\n');
    // The check runs a moment after typing stops.
    await vi.waitFor(async () => {
      await view.settle();
      expect(view.el.querySelector(".problem")?.textContent).toContain(
        "Unknown function `hasTags`",
      );
    });
    expect(view.el.querySelector(".cm-lintRange-error")).not.toBeNull();
  });

  it("saves invalid YAML as typed; the view shows its error", async () => {
    const disk = fakeDisk();
    const view = render();
    await view.settle();
    toggle(view.el).click();
    await view.settle();

    type(editorOf(view.el)!, "views: [\n");
    toggle(view.el).click();
    await view.settle();

    expect(disk.text).toBe("views: [\n");
    expect(view.alert()).toBe("Invalid YAML: did not find expected node content");
    expect(view.el.querySelector("table")).toBeNull();
  });

  it("shows a failed write and keeps the text in the editor across the modes", async () => {
    const disk = fakeDisk();
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const view = render();
    await view.settle();
    toggle(view.el).click();
    await view.settle();

    disk.fail = "/vault/Library.base: Permission denied";
    type(editorOf(view.el)!, "views: []\n");
    toggle(view.el).click();
    await view.settle();
    expect(view.alert()).toBe("Saving failed: /vault/Library.base: Permission denied");
    expect(disk.text).toBe(YAML);

    toggle(view.el).click();
    await view.settle();
    expect(editorOf(view.el)!.state.doc.toString()).toBe("views: []\n");
    expect(TestBed.inject(EditorService).unsaved()).toBe(true);
  });

  it("asks before it replaces a change on disk", async () => {
    const disk = fakeDisk();
    const view = render();
    await view.settle();
    toggle(view.el).click();
    await view.settle();

    disk.text = "views:\n  - type: cards\n";
    type(editorOf(view.el)!, "views: []\n");
    // Mod+S
    await TestBed.inject(BaseSourceService).flush();
    await view.settle();
    expect(view.alert()).toContain("This base changed on disk while you were editing.");
    expect(disk.text).toBe("views:\n  - type: cards\n");

    const message = view.el.querySelector("hx-message")!;
    expect(message.classList).toContain("hx-message-error");
    const reload = [...message.querySelectorAll<HTMLButtonElement>("button")].find(
      (b) => b.textContent!.trim() === "Reload",
    )!;
    reload.click();
    await view.settle();
    expect(editorOf(view.el)!.state.doc.toString()).toBe("views:\n  - type: cards\n");
    expect(view.alert()).toBeNull();
    expect(disk.text).toBe("views:\n  - type: cards\n");
  });

  it("shows the disk after a tab switch during a conflict and saves later edits", async () => {
    const disk = fakeDisk();
    const view = render();
    await view.settle();
    toggle(view.el).click();
    await view.settle();

    disk.text = "views:\n  - type: cards\n";
    type(editorOf(view.el)!, "views: []\n");
    await TestBed.inject(BaseSourceService).flush();
    await view.settle();
    expect(view.alert()).toContain("This base changed on disk while you were editing.");

    // Another tab is shown: the component goes, the YAML of the tab stays in its service.
    view.fixture.destroy();
    await settle();
    const notice = view.tabs.notice();
    expect(notice).toMatch(
      /^\/vault\/Library\.base changed on disk; your edits were saved to \/vault\/Library \(unsaved copy .+\)\.base$/,
    );

    // Back in the tab.
    const back = TestBed.createComponent(BaseComponent);
    const el = back.nativeElement as HTMLElement;
    await settle(back);
    expect(el.textContent).not.toContain("This base changed on disk while you were editing.");
    expect(el.querySelector("hx-message")!.textContent!.trim()).toBe(notice);
    expect(editorOf(el)!.state.doc.toString()).toBe("views:\n  - type: cards\n");

    type(editorOf(el)!, "views: [a]\n");
    await TestBed.inject(BaseSourceService).flush();
    expect(disk.text).toBe("views: [a]\n");
    back.destroy();
  });

  it("writes the typed YAML when the tab closes", async () => {
    const disk = fakeDisk();
    const view = render();
    await view.settle();
    toggle(view.el).click();
    await view.settle();

    type(editorOf(view.el)!, "views: []\n");
    view.fixture.destroy();
    await settle();
    expect(disk.text).toBe("views: []\n");
  });

  it("tells the app when the typed YAML cannot be written as the tab closes", async () => {
    const disk = fakeDisk();
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const view = render();
    await view.settle();
    toggle(view.el).click();
    await view.settle();

    disk.fail = "/vault/Library.base: Permission denied";
    type(editorOf(view.el)!, "views: []\n");
    view.fixture.destroy();
    await settle();
    expect(view.tabs.notice()).toBe(
      "Your edits of /vault/Library.base could not be saved: Saving failed: /vault/Library.base: Permission denied",
    );
    expect(error).toHaveBeenCalled();
    expect(disk.text).toBe(YAML);
    error.mockRestore();
  });

  it("names the toggle Edit base, with a tooltip, the same in both states", async () => {
    fakeDisk();
    const view = render();
    await view.settle();
    const button = toggle(view.el);
    expect(button.textContent!.trim()).toBe("Edit base");
    expect(button.getAttribute("aria-label")).toBe("Edit base");
    expect(view.el.querySelector(".source-toggle")!.getAttribute("hx-tooltip")).toBe("Edit base");

    // The state is in aria-pressed, so the name stays (the e2e test finds it by name).
    button.click();
    await view.settle();
    expect(toggle(view.el).getAttribute("aria-pressed")).toBe("true");
    expect(toggle(view.el).getAttribute("aria-label")).toBe("Edit base");
  });
});
