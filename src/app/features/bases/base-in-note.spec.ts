// @vitest-environment jsdom
import "@angular/compiler";
import { signal } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn() }));

import { backend } from "../../core/file/backend";
import type { BaseSort } from "../../core/file/backend";
import { IndexService } from "../../core/index/index.service";
import { SettingsService } from "../../core/settings/settings.service";
import type { BaseChoice } from "../../core/tabs/tabs.service";
import { TabsService } from "../../core/tabs/tabs.service";
import { VaultOpsService } from "../../core/workspace/vault-ops.service";
import { WorkspaceService } from "../../core/workspace/workspace.service";
import type { BaseBlock } from "./base-block";
import { BASE_BLOCK } from "./base-block";
import { BaseComponent } from "./base.component";
import {
  fakeBackend,
  initBaseTests,
  onlyFileName,
  overrideBaseComponents,
  renamer,
  settle,
  status,
  table,
} from "./base.testing";

describe("BaseComponent in a note", () => {
  beforeAll(initBaseTests);
  function renderBlock(block: BaseBlock, files: string[]) {
    const tabs = {
      notice: signal<string | null>(null),
      openBase: vi.fn(),
      editBase: vi.fn().mockResolvedValue(undefined),
    };
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        { provide: BASE_BLOCK, useValue: block },
        {
          provide: IndexService,
          useValue: { status: signal(status("ready")), revision: signal(0) },
        },
        { provide: SettingsService, useValue: { previewTabs: signal(true) } },
        { provide: TabsService, useValue: tabs },
        { provide: VaultOpsService, useValue: renamer },
        {
          provide: WorkspaceService,
          useValue: { vaultRoot: signal("/vault"), vaultFiles: signal(files) },
        },
      ],
    });
    overrideBaseComponents();
    const fixture = TestBed.createComponent(BaseComponent);
    return { fixture, tabs, el: fixture.nativeElement as HTMLElement };
  }
  const choice = () => signal<BaseChoice>({ view: null, sort: null });

  it("shows no hint for a base in a note, though its view lists only the file name", async () => {
    fakeBackend(async () => onlyFileName());
    const { fixture, el } = renderBlock(
      { source: "views:\n  - type: table\n", note: "/vault/Home.md", choice: choice() },
      ["Home.md"],
    );
    await settle(fixture);
    expect(backend.baseQuery).toHaveBeenCalled();
    expect(el.querySelector(".hint")).toBeNull();
  });

  it("offers no filter bar in a base block or an embed", async () => {
    fakeBackend(async () => table("Dune"));
    for (const block of [
      { source: "views:\n  - type: table\n", note: "/vault/Home.md", choice: choice() },
      { embed: "Library.base", note: "/vault/Home.md", choice: choice() },
    ]) {
      const { fixture, el } = renderBlock(block, ["Library.base", "Home.md"]);
      await settle(fixture);
      expect(el.querySelector("table")).not.toBeNull();
      expect(el.querySelector(".filter-toggle")).toBeNull();
      expect(el.querySelector("app-base-filter-bar")).toBeNull();
    }
  });

  it("offers no Group by on a board in a base block or an embed", async () => {
    fakeBackend(async () => ({
      ...table("Dune"),
      kanban: { image: false, imageFit: "cover", imageAspectRatio: 1, columnWidth: 300 },
    }));
    for (const block of [
      { source: "views:\n  - type: kanban\n", note: "/vault/Home.md", choice: choice() },
      { embed: "Library.base", note: "/vault/Home.md", choice: choice() },
    ]) {
      const { fixture, el } = renderBlock(block, ["Library.base", "Home.md"]);
      await settle(fixture);
      expect(el.querySelector("app-base-kanban")).not.toBeNull();
      expect(el.querySelector(".group-by")).toBeNull();
    }
  });

  it("keeps a clicked sort as a choice of the moment in a block, and writes no file", async () => {
    const queries: (BaseSort | null)[] = [];
    fakeBackend(async (_source, _view, sort) => {
      queries.push(sort);
      return table("Dune");
    });
    const sortChoice = choice();
    const { fixture, el } = renderBlock(
      { source: "views:\n  - type: table\n", note: "/vault/Home.md", choice: sortChoice },
      ["Home.md"],
    );
    await settle(fixture);
    el.querySelectorAll<HTMLElement>("thead th")[1]!.querySelector("button")!.click();
    await settle(fixture);
    expect(sortChoice().sort).toEqual({ property: "count", direction: "ASC" });
    expect(queries.at(-1)).toEqual({ property: "count", direction: "ASC" });
    expect(backend.replaceTextFile).not.toHaveBeenCalled();
  });

  it("offers Edit base on an embed, which opens its file in the YAML mode", async () => {
    fakeBackend(async () => table("Dune"));
    const { fixture, tabs, el } = renderBlock(
      { embed: "Library.base", note: "/vault/Home.md", choice: choice() },
      ["Library.base", "Home.md"],
    );
    await settle(fixture);
    const button = el.querySelector<HTMLButtonElement>("button.edit-base")!;
    expect(button.getAttribute("aria-label")).toBe("Edit base");
    expect(button.getAttribute("hx-tooltip")).toBe("Edit base");
    button.click();
    expect(tabs.editBase).toHaveBeenCalledWith("/vault/Library.base");
  });

  it("tells the app when the file of an embed cannot be opened for editing", async () => {
    fakeBackend(async () => table("Dune"));
    const { fixture, tabs, el } = renderBlock(
      { embed: "Library.base", note: "/vault/Home.md", choice: choice() },
      ["Library.base"],
    );
    tabs.editBase.mockRejectedValue("not readable");
    fixture.detectChanges();
    el.querySelector<HTMLButtonElement>("button.edit-base")!.click();
    await settle();
    expect(tabs.notice()).toBe("not readable");
  });

  it("shows no action on a base block, which has no file, nor on an embed without one", async () => {
    fakeBackend(async () => table("Dune"));
    const block = renderBlock({ source: "views: []", note: "/vault/Home.md", choice: choice() }, [
      "Library.base",
    ]);
    block.fixture.detectChanges();
    expect(block.el.querySelector(".edit-base")).toBeNull();
    const missing = renderBlock({ embed: "Gone.base", note: "/vault/Home.md", choice: choice() }, [
      "Library.base",
    ]);
    missing.fixture.detectChanges();
    expect(missing.el.querySelector(".edit-base")).toBeNull();
  });

  it.each([
    ["reading view", false],
    ["live preview", true],
  ])("shows the HTML of a formula in the %s", async (_, editable) => {
    const base = onlyFileName();
    fakeBackend(async () => ({
      ...base,
      columns: [{ id: "formula.x", label: "x" }],
      rows: [{ ...base.rows[0]!, cells: [{ type: "html", value: "<b>bold</b>" }] }],
    }));
    const { fixture, el } = renderBlock(
      { source: "views: []", note: "/vault/Home.md", choice: choice(), editable },
      ["Home.md"],
    );
    await settle(fixture);
    expect(el.querySelector("td b")!.textContent).toBe("bold");
  });
});
