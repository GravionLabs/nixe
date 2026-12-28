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
import { BaseSourceService } from "../../core/editor/base-source.service";
import { fakeFile, initBaseTests, render, renamer, table } from "./base.testing";

const invokeMock = vi.mocked(invoke);

describe("BaseComponent new note", () => {
  beforeAll(initBaseTests);
  const FILTERED =
    'filters:\n  and:\n    - file.inFolder("sub")\n    - status == "reading"\nviews:\n  - type: table\n    name: All\n';
  const WITH_OR =
    'filters:\n  or:\n    - status == "a"\n    - status == "b"\nviews:\n  - type: table\n';

  afterEach(() => {
    TestBed.resetTestingModule();
    invokeMock.mockClear();
  });

  function disk(yaml: string) {
    fakeFile(yaml, { query: async () => table("Untitled") });
    renamer.createNote.mockReset().mockResolvedValue("/vault/sub/Untitled.md");
    renamer.rename.mockReset().mockResolvedValue("/vault/sub/Dune.md");
    return renamer;
  }
  const button = (el: HTMLElement) => el.querySelector<HTMLButtonElement>(".new-note")!;
  const field = (el: HTMLElement) =>
    el.querySelector<HTMLInputElement>('input[aria-label="Name of the new note"]');

  it("creates the note when the command asks for it", async () => {
    const ops = disk(FILTERED);
    const view = render();
    await view.settle();
    TestBed.inject(BaseSourceService).requestNewNote();
    await view.settle();

    expect(ops.createNote).toHaveBeenCalledWith("/vault/sub", { open: false });
    expect(field(view.el)!.value).toBe("Untitled");
  });

  it("creates the note in the folder with the properties and shows its name field", async () => {
    const ops = disk(FILTERED);
    const view = render();
    await view.settle();
    button(view.el).click();
    await view.settle();

    expect(ops.createNote).toHaveBeenCalledWith("/vault/sub", { open: false });
    expect(invokeMock).toHaveBeenCalledWith("replace_text_file", {
      path: "/vault/sub/Untitled.md",
      expected: "",
      content: "---\nstatus: reading\n---\n",
    });
    expect(field(view.el)!.value).toBe("Untitled");
    expect(view.el.textContent).not.toContain("may not match");
  });

  it("renames the file on Enter and refuses a name with its reason", async () => {
    const ops = disk(FILTERED);
    const view = render();
    await view.settle();
    button(view.el).click();
    await view.settle();

    const input = field(view.el)!;
    input.value = "Dune";
    ops.rename.mockRejectedValueOnce("That name is taken.");
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter" }));
    await view.settle();
    expect(view.alert()).toBe("That name is taken.");
    expect(field(view.el)).not.toBeNull();

    field(view.el)!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter" }));
    await view.settle();
    expect(ops.rename).toHaveBeenLastCalledWith("/vault/sub/Untitled.md", "Dune");
    expect(field(view.el)).toBeNull();
  });

  it("creates the note for an or filter and says it may not show", async () => {
    const ops = disk(WITH_OR);
    const view = render();
    await view.settle();
    button(view.el).click();
    await view.settle();

    expect(ops.createNote).toHaveBeenCalledWith(undefined, { open: false });
    expect(view.el.textContent).toContain("may not match");
    const open = [...view.el.querySelectorAll("button")].find((b) =>
      b.textContent!.includes("Open it"),
    )!;
    open.click();
    expect(view.tabs.openPreview).toHaveBeenCalledWith("/vault/sub/Untitled.md");
  });
});
