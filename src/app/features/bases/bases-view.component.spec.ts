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

import { CommandRegistry } from "../../core/commands/command-registry";
import { TabsService } from "../../core/tabs/tabs.service";
import { VaultOpsService } from "../../core/workspace/vault-ops.service";
import { WorkspaceService } from "../../core/workspace/workspace.service";
import { BasesViewComponent, baseRows } from "./bases-view.component";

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
  const ops = { rename: vi.fn() };

  beforeAll(() => {
    TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting());
  });

  beforeEach(() => {
    vi.clearAllMocks();
    vaultFiles.set([]);
    activeBase.set(null);
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        { provide: WorkspaceService, useValue: { vaultFiles, vaultRoot: signal("/v") } },
        { provide: TabsService, useValue: tabs },
        { provide: CommandRegistry, useValue: commands },
        { provide: VaultOpsService, useValue: ops },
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
      expect(items.map((i) => i.label)).toEqual(["Rename"]);
      items[0].command?.({} as never);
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
});
