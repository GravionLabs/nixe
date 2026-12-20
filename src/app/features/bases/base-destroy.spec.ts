// @vitest-environment jsdom
import "@angular/compiler";
import { readFileSync } from "node:fs";
import { signal } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

const invokeMock = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke: invokeMock }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn().mockResolvedValue(() => undefined) }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ ask: vi.fn() }));
vi.mock("@tauri-apps/plugin-opener", () => ({ openPath: vi.fn(), openUrl: vi.fn() }));

import { BaseSourceService } from "../../core/editor/base-source.service";
import { EditorService } from "../../core/editor/editor.service";
import { IndexService } from "../../core/index/index.service";
import { SettingsService } from "../../core/settings/settings.service";
import { CURRENT_TAB, TabsService } from "../../core/tabs/tabs.service";
import { VaultOpsService } from "../../core/workspace/vault-ops.service";
import { WorkspaceService } from "../../core/workspace/workspace.service";
import { BaseCellComponent } from "./base-cell.component";
import { BaseFilterBarComponent } from "./base-filter-bar.component";
import { BaseSourceComponent } from "./base-source.component";
import { BaseComponent } from "./base.component";

describe("BaseComponent destroy", () => {
  beforeAll(() => {
    TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting());
  });

  afterEach(() => {
    delete (document as { elementFromPoint?: unknown }).elementFromPoint;
  });

  it("cancels a running column drag: the release after it moves nothing", async () => {
    invokeMock.mockImplementation(async (command: string) => {
      if (command === "is_utf8_file") return true;
      if (command === "read_text_file") {
        return "views:\n  - type: table\n    order: [file.name, count]\n";
      }
      if (command === "base_views") return [{ name: "All", type: "table" }];
      if (command === "base_query") {
        return {
          view: "All",
          columns: [
            { id: "file.name", label: "file.name" },
            { id: "count", label: "count" },
          ],
          rows: [],
          grouping: null,
          cards: null,
          unsupported: [],
        };
      }
      return undefined;
    });
    TestBed.configureTestingModule({
      providers: [
        {
          provide: CURRENT_TAB,
          useValue: {
            base: signal("/vault/Library.base"),
            baseChoice: signal({ view: null, sort: null }),
            baseNaming: signal(false),
          },
        },
        BaseSourceService,
        EditorService,
        {
          provide: IndexService,
          useValue: { status: signal({ state: "ready" }), revision: signal(0) },
        },
        {
          provide: SettingsService,
          useValue: { previewTabs: signal(true), dark: signal(false), zoom: signal(100) },
        },
        { provide: TabsService, useValue: { notice: signal(null), tabsOf: () => [] } },
        { provide: VaultOpsService, useValue: {} },
        { provide: WorkspaceService, useValue: { vaultRoot: signal("/vault") } },
      ],
    });
    for (const [component, name] of [
      [BaseComponent, "base"],
      [BaseCellComponent, "base-cell"],
      [BaseFilterBarComponent, "base-filter-bar"],
      [BaseSourceComponent, "base-source"],
    ] as const) {
      TestBed.overrideComponent(component, {
        set: {
          templateUrl: undefined,
          styleUrl: undefined,
          template: readFileSync(`src/app/features/bases/${name}.component.html`, "utf8"),
        },
      });
    }
    const fixture = TestBed.createComponent(BaseComponent);
    const headers = () => [...(fixture.nativeElement as HTMLElement).querySelectorAll("thead th")];
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(headers()).toHaveLength(2);
    });
    const [first, second] = headers();
    const hitTest = vi.fn(() => second!);
    document.elementFromPoint = hitTest;
    first!.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0 }));
    window.dispatchEvent(new PointerEvent("pointermove", { clientX: 40 }));
    expect(hitTest).toHaveBeenCalledTimes(1);

    fixture.destroy();
    window.dispatchEvent(new PointerEvent("pointermove", { clientX: 60 }));
    window.dispatchEvent(new PointerEvent("pointerup", { clientX: 60 }));

    expect(hitTest).toHaveBeenCalledTimes(1);
  });
});
