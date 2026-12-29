// @vitest-environment jsdom
import "@angular/compiler";
import { readFileSync } from "node:fs";
import { signal } from "@angular/core";
import type { HxMenuItem } from "@gravionlabs/helix-ui";
import { TestBed } from "@angular/core/testing";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn() }));
vi.mock("../../core/file/backend", () => ({ backend: { backlinks: vi.fn() } }));

import { CommandRegistry } from "../../core/commands/command-registry";
import { TabsService } from "../../core/tabs/tabs.service";
import { backend } from "../../core/file/backend";
import { ShellService } from "../../core/shell/shell.service";
import { VaultUndoService } from "../../core/workspace/vault-undo.service";
import { VaultOpsService } from "../../core/workspace/vault-ops.service";
import { WorkspaceService } from "../../core/workspace/workspace.service";
import { BasesViewComponent, baseRows } from "./bases-view.component";
import { DialogService } from "../../core/dialog/dialog.service";
import { DialogFake } from "../../../testing/dialog-fake";

describe("baseRows", () => {
  it("keeps the .base files, sorted by name, with their folder", () => {
    expect(
      baseRows(["b.md", "z/Books.base", "Areas.base", "a/books.base", "img.png", "x/Note 10.base"]),
    ).toEqual([
      { path: "Areas.base", name: "Areas", folder: "" },
      { path: "a/books.base", name: "books", folder: "a" },
      { path: "z/Books.base", name: "Books", folder: "z" },
      { path: "x/Note 10.base", name: "Note 10", folder: "x" },
    ]);
  });
});

describe("BasesViewComponent", () => {
  const vaultFiles = signal<readonly string[] | null>([]);
  const activeBase = signal<string | null>(null);
  const tabs = {
    openBase: vi.fn(),
    editBase: vi.fn().mockResolvedValue(undefined),
    activeTab: () => ({ base: activeBase }),
  };
  const commands = { execute: vi.fn(() => true) };
  const ops = {
    rename: vi.fn(),
    duplicateBase: vi.fn(),
    trashRestorable: vi.fn(),
    restore: vi.fn(),
  };
  const undo = {
    notice: signal<{ text: string; undo: boolean; run?: () => unknown } | null>(null),
  };
  const shell = { show: vi.fn() };
  const reveal = vi.fn();
  let dialogs: DialogFake;

  beforeAll(() => {
    TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting());
  });

  beforeEach(() => {
    vi.clearAllMocks();
    dialogs = new DialogFake();
    vaultFiles.set([]);
    undo.notice.set(null);
    vi.mocked(backend.backlinks).mockResolvedValue([]);
    activeBase.set(null);
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        { provide: DialogService, useValue: dialogs },
        { provide: WorkspaceService, useValue: { vaultFiles, vaultRoot: signal("/v"), reveal } },
        { provide: TabsService, useValue: tabs },
        { provide: CommandRegistry, useValue: commands },
        { provide: VaultOpsService, useValue: ops },
        { provide: VaultUndoService, useValue: undo },
        { provide: ShellService, useValue: shell },
      ],
    });
    TestBed.overrideComponent(BasesViewComponent, {
      set: {
        templateUrl: undefined,
        styleUrl: undefined,
        template: readFileSync("src/app/features/bases/bases-view.component.html", "utf8"),
      },
    });
  });

  function render(): HTMLElement {
    const fixture = TestBed.createComponent(BasesViewComponent);
    fixture.detectChanges();
    return fixture.nativeElement as HTMLElement;
  }

  const buttons = (el: HTMLElement) => [...el.querySelectorAll<HTMLButtonElement>("button")];

  it("shows a hint with the New base button in a vault without bases", () => {
    vaultFiles.set(["a.md"]);
    const el = render();
    expect(el.querySelector(".status")?.textContent).toContain("No bases");
    buttons(el)
      .find((b) => b.textContent?.trim() === "New base")
      ?.click();
    expect(commands.execute).toHaveBeenCalledWith("new-base");
  });

  it("lists the bases by name with their folder, follows the vault and opens one", () => {
    vaultFiles.set(["z/Books.base", "a.md"]);
    const fixture = TestBed.createComponent(BasesViewComponent);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    const rows = () =>
      [...el.querySelectorAll("li")].map((li) =>
        [...li.querySelectorAll(".hx-list-row-label, .folder")].map((s) => s.textContent?.trim()),
      );
    expect(rows()).toEqual([["Books", "z"]]);

    vaultFiles.set(["z/Books.base", "Areas.base"]);
    fixture.detectChanges();
    expect(rows()).toEqual([["Areas"], ["Books", "z"]]);

    el.querySelector<HTMLButtonElement>("li button")?.click();
    expect(tabs.openBase).toHaveBeenCalledWith("/v/Areas.base");
    expect(el.querySelector(".status")).toBeNull();
  });

  it("has a hover action Edit base that opens the YAML, while the row opens the view", async () => {
    vaultFiles.set(["z/Books.base"]);
    const fixture = TestBed.createComponent(BasesViewComponent);
    const failed = vi.fn();
    fixture.componentInstance.failed.subscribe(failed);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    const edit = el.querySelector<HTMLButtonElement>("li button.edit")!;
    expect(edit.getAttribute("aria-label")).toBe("Edit base");
    expect(edit.getAttribute("hx-tooltip")).toBe("Edit base");
    edit.click();
    expect(tabs.editBase).toHaveBeenCalledWith("/v/z/Books.base");
    expect(tabs.openBase).not.toHaveBeenCalled();

    tabs.editBase.mockRejectedValue("not readable");
    edit.click();
    await new Promise((resolve) => setTimeout(resolve));
    expect(failed).toHaveBeenCalledWith("not readable");
  });

  it("runs the New base command from the header button", () => {
    const el = render();
    el.querySelector<HTMLButtonElement>("header button")?.click();
    expect(commands.execute).toHaveBeenCalledWith("new-base");
  });

  describe("rename", () => {
    const input = (el: HTMLElement) => el.querySelector<HTMLInputElement>("li input");
    const key = (el: HTMLElement, name: string) =>
      input(el)!.dispatchEvent(new KeyboardEvent("keydown", { key: name }));

    it("edits the name of a row on F2 and renames on Enter", async () => {
      ops.rename.mockResolvedValue("/v/z/Reads.base");
      vaultFiles.set(["z/Books.base"]);
      const fixture = TestBed.createComponent(BasesViewComponent);
      fixture.detectChanges();
      const el = fixture.nativeElement as HTMLElement;
      el.querySelector("li .row")!.dispatchEvent(new KeyboardEvent("keydown", { key: "F2" }));
      fixture.detectChanges();
      expect(input(el)!.value).toBe("Books");
      input(el)!.value = "Reads";
      key(el, "Enter");
      await new Promise((resolve) => setTimeout(resolve));
      fixture.detectChanges();
      expect(ops.rename).toHaveBeenCalledWith("/v/z/Books.base", "Reads.base");
      expect(input(el)).toBeNull();
    });

    it("offers Rename in the context menu", () => {
      vaultFiles.set(["Books.base"]);
      const fixture = TestBed.createComponent(BasesViewComponent);
      fixture.detectChanges();
      const el = fixture.nativeElement as HTMLElement;
      el.querySelector("li .row")!.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true }));
      const items = (fixture.componentInstance as unknown as { menuItems: HxMenuItem[] }).menuItems;
      expect(items.map((i) => i.label)).toEqual([
        "Edit base",
        "Rename",
        "Duplicate",
        "Reveal in file tree",
        "Delete",
      ]);
      items[1].command?.({} as never);
      fixture.detectChanges();
      expect(input(el)).not.toBeNull();
    });

    it("cancels on Escape and refuses a taken name inline", async () => {
      ops.rename.mockRejectedValue("already exists: /v/Reads.base");
      vaultFiles.set(["Books.base"]);
      const fixture = TestBed.createComponent(BasesViewComponent);
      fixture.detectChanges();
      const el = fixture.nativeElement as HTMLElement;
      const start = () => {
        el.querySelector("li .row")!.dispatchEvent(new KeyboardEvent("keydown", { key: "F2" }));
        fixture.detectChanges();
      };
      start();
      key(el, "Escape");
      fixture.detectChanges();
      expect(input(el)).toBeNull();
      expect(ops.rename).not.toHaveBeenCalled();

      start();
      input(el)!.value = "Reads";
      key(el, "Enter");
      await new Promise((resolve) => setTimeout(resolve));
      fixture.detectChanges();
      expect(input(el)).not.toBeNull();
      expect(el.querySelector('[role="alert"]')?.textContent).toContain("already exists");
    });
  });

  describe("menu actions", () => {
    const setup = (files: string[] = ["z/Books.base"]) => {
      vaultFiles.set(files);
      const fixture = TestBed.createComponent(BasesViewComponent);
      fixture.detectChanges();
      const el = fixture.nativeElement as HTMLElement;
      el.querySelector("li .row")!.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true }));
      const items = (fixture.componentInstance as unknown as { menuItems: HxMenuItem[] }).menuItems;
      const run = async (label: string) => {
        items.find((i) => i.label === label)?.command?.({} as never);
        await new Promise((resolve) => setTimeout(resolve));
        fixture.detectChanges();
      };
      return { el, run, fixture };
    };

    it("has a … button per row that opens the menu", () => {
      const { el } = setup();
      const more = el.querySelector<HTMLButtonElement>("li button.more")!;
      expect(more.getAttribute("aria-label")).toBe("Base actions");
      expect(() => more.click()).not.toThrow();
    });

    it("duplicates a base and opens the copy in rename", async () => {
      ops.duplicateBase.mockResolvedValue("/v/z/Books copy.base");
      const { el, run } = setup(["z/Books.base"]);
      vaultFiles.set(["z/Books.base", "z/Books copy.base"]);
      await run("Duplicate");
      expect(ops.duplicateBase).toHaveBeenCalledWith("/v/z/Books.base");
      expect(el.querySelector<HTMLInputElement>("li input")?.value).toBe("Books copy");
    });

    it("reveals a base in the file tree", async () => {
      const { run } = setup();
      await run("Reveal in file tree");
      expect(shell.show).toHaveBeenCalledWith("files");
      expect(reveal).toHaveBeenCalledWith("/v/z/Books.base");
    });

    it("deletes to the trash with Undo that restores it", async () => {
      ops.trashRestorable.mockResolvedValue("/v/.trash/Books.base");
      const { run } = setup();
      await run("Delete");
      expect(dialogs.asked).toEqual([]);
      expect(ops.trashRestorable).toHaveBeenCalledWith("/v/z/Books.base");
      expect(undo.notice()?.undo).toBe(true);
      await undo.notice()?.run?.();
      expect(ops.restore).toHaveBeenCalledWith("/v/.trash/Books.base", "/v/z/Books.base");
    });

    it("lists embedding notes first and keeps the base when refused", async () => {
      vi.mocked(backend.backlinks).mockResolvedValue([
        { source: "n.md", kind: "embed" },
        { source: "m.md", kind: "link" },
      ] as never);
      const { run } = setup();
      await run("Delete");
      expect(dialogs.asked[0]!.message).toContain("• n.md");
      expect(dialogs.asked[0]!.message).not.toContain("m.md");
      expect(ops.trashRestorable).not.toHaveBeenCalled();
    });

    it("deletes on the Delete key of a row", async () => {
      ops.trashRestorable.mockResolvedValue("/v/.trash/Books.base");
      const { el } = setup();
      el.querySelector("li .row")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Delete" }));
      await new Promise((resolve) => setTimeout(resolve));
      expect(ops.trashRestorable).toHaveBeenCalled();
    });
  });
});
