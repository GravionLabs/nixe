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
import { ask } from "@tauri-apps/plugin-dialog";
import { parse } from "yaml";
import { fakeFile, initBaseTests, menuItem, render } from "./base.testing";

const invokeMock = vi.mocked(invoke);

describe("BaseComponent views: add, rename, duplicate, type and delete", () => {
  beforeAll(initBaseTests);
  const YAML = [
    "views:",
    "  - type: table",
    "    name: All",
    "    order: [file.name, count]",
    "  - type: table",
    "    name: Second",
    "",
  ].join("\n");
  const NOTE =
    "Intro\n![[Library.base#All]] and [[Library.base#All|the list]] [[Other.base#All]]\n";
  let links: { source: string; heading: string | null; line: number; kind: string }[];

  afterEach(() => {
    TestBed.resetTestingModule();
    invokeMock.mockClear();
    vi.mocked(ask).mockReset();
    document.body.querySelectorAll("hx-menu, .cdk-overlay-container").forEach((e) => e.remove());
  });

  function fakeDisk(text = YAML) {
    links = [{ source: "Note.md", heading: "All", line: 2, kind: "embed" }];
    return fakeFile(text, {
      others: { "/vault/Note.md": NOTE },
      views: (source) => {
        const views = (parse(source) as { views?: { name?: string; type: string }[] }).views;
        return (views ?? []).map((v) => ({ name: v.name ?? null, type: v.type }));
      },
      commands: { backlinks: () => links },
    });
  }

  const names = (view: ReturnType<typeof render>) =>
    [...view.el.querySelectorAll("hx-select-button button")].map((b) => b.textContent!.trim());
  const menu = async (view: ReturnType<typeof render>, label: string) => {
    view.el.querySelector<HTMLElement>(".view-menu")!.click();
    await view.settle();
    menuItem(label).click();
    await view.settle();
  };
  const type = async (view: ReturnType<typeof render>, name: string) => {
    const input = view.el.querySelector<HTMLInputElement>(".rename input")!;
    input.value = name;
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter" }));
    await view.settle();
  };

  it("adds a table view with the order of the shown one and opens it in rename", async () => {
    const disk = fakeDisk();
    const view = render();
    await view.settle();
    view.el.querySelector<HTMLElement>(".add-view")!.click();
    await view.settle();

    expect(disk.text).toBe(
      `${YAML}  - type: table\n    name: View 3\n    order: [file.name, count]\n`,
    );
    const input = view.el.querySelector<HTMLInputElement>(".rename input")!;
    expect(input.value).toBe("View 3");
    expect(document.activeElement).toBe(input);

    await type(view, "Fresh");
    expect(disk.text).toContain("    name: Fresh\n");
    expect(names(view)).toEqual(["All", "Second", "Fresh"]);
  });

  it("renames, keeps the field open for a name that is empty or taken, and Escape cancels", async () => {
    const disk = fakeDisk();
    vi.mocked(ask).mockResolvedValue(true);
    const view = render();
    await view.settle();
    await menu(view, "Rename");

    await type(view, "  ");
    expect(view.alert()).toBe("The name cannot be empty.");
    await type(view, "Second");
    expect(view.alert()).toBe("Another view has this name.");
    expect(disk.writes).toEqual([]);

    view.el
      .querySelector(".rename input")!
      .dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    await view.settle();
    expect(view.el.querySelector(".rename input")).toBeNull();
    expect(disk.writes).toEqual([]);
  });

  it("rewrites the embeds of a renamed view after the confirmation that lists the notes", async () => {
    const disk = fakeDisk();
    vi.mocked(ask).mockResolvedValue(true);
    const view = render();
    await view.settle();
    await menu(view, "Rename");
    await type(view, "Everything");

    expect(vi.mocked(ask).mock.calls[0]![0]).toContain("• Note.md (2)");
    expect(disk.text).toContain("    name: Everything\n");
    expect(disk.others["/vault/Note.md"]).toBe(
      "Intro\n![[Library.base#Everything]] and [[Library.base#Everything|the list]] [[Other.base#All]]\n",
    );
    expect(names(view)).toEqual(["Everything", "Second"]);
  });

  it("leaves the notes alone when the user declines, and the view too", async () => {
    const disk = fakeDisk();
    vi.mocked(ask).mockResolvedValue(false);
    const view = render();
    await view.settle();
    await menu(view, "Rename");
    await type(view, "Everything");

    expect(disk.writes).toEqual([]);
    expect(view.el.querySelector(".rename input")).not.toBeNull();
  });

  it("does not ask for a view no note names", async () => {
    const disk = fakeDisk();
    links = [];
    const view = render();
    await view.settle();
    await menu(view, "Rename");
    links.length = 0;
    await type(view, "Everything");
    expect(ask).not.toHaveBeenCalled();
    expect(disk.text).toContain("name: Everything");
  });

  it("refuses a name an embed cannot hold", async () => {
    const disk = fakeDisk();
    const view = render();
    await view.settle();
    await menu(view, "Rename");
    await type(view, "a|b");
    expect(view.alert()).toContain("cannot have");
    expect(disk.writes).toEqual([]);
  });

  it("duplicates a view after it and opens the copy in rename", async () => {
    const disk = fakeDisk();
    const view = render();
    await view.settle();
    await menu(view, "Duplicate");

    expect(disk.text).toBe(
      [
        "views:",
        "  - type: table",
        "    name: All",
        "    order: [file.name, count]",
        "  - type: table",
        "    name: All 2",
        "    order: [file.name, count]",
        "  - type: table",
        "    name: Second",
        "",
      ].join("\n"),
    );
    expect(view.el.querySelector<HTMLInputElement>(".rename input")!.value).toBe("All 2");
  });

  it("shows a view as cards and back", async () => {
    const disk = fakeDisk();
    const view = render();
    await view.settle();
    await menu(view, "Show as cards");
    expect(disk.text).toBe(YAML.replace("type: table", "type: cards"));
    expect(menuItem("Show as cards")).toBeUndefined();
  });

  it("shows the opposite entry for a cards view", async () => {
    fakeDisk(YAML.replace("type: table", "type: cards"));
    const view = render();
    await view.settle();
    // The cards view is the first: the menu key opens the shown one, a right click this one.
    view.el
      .querySelector("hx-select-button button")!
      .dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
    await view.settle();
    expect(menuItem("Show as table")).toBeDefined();
  });

  it("deletes a view; the embedded one is named first", async () => {
    const disk = fakeDisk();
    vi.mocked(ask).mockResolvedValue(true);
    const view = render();
    await view.settle();
    await menu(view, "Delete");

    expect(vi.mocked(ask).mock.calls[0]![0]).toContain("• Note.md");
    expect(disk.text).toBe("views:\n  - type: table\n    name: Second\n");
  });

  it("keeps a view the user does not want deleted, and asks for none that is not embedded", async () => {
    const disk = fakeDisk();
    vi.mocked(ask).mockResolvedValue(false);
    const view = render();
    await view.settle();
    await menu(view, "Delete");
    expect(disk.writes).toEqual([]);

    links.length = 0;
    await menu(view, "Delete");
    expect(ask).toHaveBeenCalledTimes(1);
    expect(disk.text).toBe("views:\n  - type: table\n    name: Second\n");
  });

  it("cannot delete the last view", async () => {
    const disk = fakeDisk("views:\n  - type: table\n    name: Only\n");
    const view = render();
    await view.settle();
    view.el.querySelector<HTMLElement>(".view-menu")!.click();
    await view.settle();
    menuItem("Delete").click();
    await view.settle();
    expect(disk.writes).toEqual([]);
  });

  it("opens the menu of the view that is right clicked and of the shown one with the menu key", async () => {
    fakeDisk();
    const view = render();
    await view.settle();
    const buttons = [...view.el.querySelectorAll<HTMLElement>("hx-select-button button")];
    buttons[1]!.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
    await view.settle();
    expect(menuItem("Rename")).toBeDefined();
    menuItem("Rename").click();
    await view.settle();
    expect(view.el.querySelector<HTMLInputElement>(".rename input")!.value).toBe("Second");
    view.el
      .querySelector(".rename input")!
      .dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    await view.settle();

    view.el
      .querySelector("hx-select-button")!
      .dispatchEvent(new KeyboardEvent("keydown", { key: "ContextMenu", bubbles: true }));
    await view.settle();
    expect(menuItem("Duplicate")).toBeDefined();
  });

  it("explains a base it cannot change", async () => {
    const disk = fakeDisk("views: [{ type: table, name: All }]\n");
    const view = render();
    await view.settle();
    view.el.querySelector<HTMLElement>(".add-view")!.click();
    await view.settle();
    expect(view.alert()).toContain("cannot be changed here safely");
    expect(disk.writes).toEqual([]);
  });
});
