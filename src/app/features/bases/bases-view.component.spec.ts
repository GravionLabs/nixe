// @vitest-environment jsdom
import "@angular/compiler";
import { readFileSync } from "node:fs";
import { signal } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn() }));

import { CommandRegistry } from "../../core/commands/command-registry";
import { TabsService } from "../../core/tabs/tabs.service";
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
  const tabs = { openBase: vi.fn(), activeTab: () => ({ base: activeBase }) };
  const commands = { execute: vi.fn(() => true) };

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

  it("runs the New base command from the header button", () => {
    const el = render();
    el.querySelector<HTMLButtonElement>("header button")?.click();
    expect(commands.execute).toHaveBeenCalledWith("new-base");
  });
});
