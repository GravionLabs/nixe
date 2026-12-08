// @vitest-environment jsdom
import "@angular/compiler";
import { signal } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";

import { DocumentService } from "../file/document.service";
import { ScriptsService } from "../scripts/scripts.service";
import { SettingsService } from "../settings/settings.service";
import { TabsService } from "../tabs/tabs.service";
import { WorkspaceService } from "../workspace/workspace.service";
import { PanelStateService } from "./panel-state.service";

function setup(opts: {
  vault: boolean;
  pdf: boolean;
  outcome: boolean;
  path?: string | null;
  open?: boolean;
  workspace?: boolean;
}) {
  TestBed.configureTestingModule({
    providers: [
      {
        provide: DocumentService,
        useValue: { path: signal(opts.path === undefined ? "a.md" : opts.path) },
      },
      { provide: WorkspaceService, useValue: { vaultRoot: signal(opts.vault ? "/v" : null) } },
      {
        provide: SettingsService,
        useValue: { panelOpen: signal(opts.open ?? true), panelTab: signal("links") },
      },
      { provide: ScriptsService, useValue: { outcome: signal(opts.outcome ? {} : null) } },
      {
        provide: TabsService,
        useValue: {
          activePdf: signal(opts.pdf ? {} : null),
          showWorkspace: signal(opts.workspace ?? true),
        },
      },
    ],
  });
  return TestBed.inject(PanelStateService);
}

beforeAll(() => {
  TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting());
});

describe("PanelStateService.views", () => {
  beforeEach(() => TestBed.resetTestingModule());

  it("offers every view of a note in a vault", () => {
    const ids = setup({ vault: true, pdf: false, outcome: false })
      .views()
      .map((v) => v.id);
    expect(ids).toEqual(["outline", "properties", "links", "related"]);
  });

  it("offers no links outside a vault", () => {
    const ids = setup({ vault: false, pdf: false, outcome: false })
      .views()
      .map((v) => v.id);
    expect(ids).toEqual(["outline", "properties"]);
  });

  it("offers the outline only for a PDF", () => {
    const ids = setup({ vault: true, pdf: true, outcome: false })
      .views()
      .map((v) => v.id);
    expect(ids).toEqual(["outline"]);
  });

  it("adds the result while a script has one", () => {
    const ids = setup({ vault: true, pdf: false, outcome: true })
      .views()
      .map((v) => v.id);
    expect(ids).toEqual(["outline", "properties", "links", "related", "result"]);
  });
});

describe("PanelStateService.showRail", () => {
  beforeEach(() => TestBed.resetTestingModule());

  it.each([true, false])("shows with a note, panel open: %s", (open) => {
    const state = setup({ vault: true, pdf: false, outcome: false, open });
    expect(state.showRail()).toBe(true);
    expect(state.showPanel()).toBe(open);
  });

  it("shows with a PDF, which has no note path, and offers the shown view", () => {
    const state = setup({ vault: true, pdf: true, outcome: false, path: null });
    expect(state.showRail()).toBe(true);
    // Links is stored; the PDF shows the outline.
    expect(state.panelTab()).toBe("outline");
  });

  it("shows with a script result and offers only that without a note", () => {
    const state = setup({ vault: true, pdf: false, outcome: true, path: null });
    expect(state.showRail()).toBe(true);
    expect(state.views().map((v) => v.id)).toEqual(["result"]);
  });

  it("is hidden without a note, a PDF and a result", () => {
    expect(setup({ vault: true, pdf: false, outcome: false, path: null }).showRail()).toBe(false);
  });

  it("is hidden while no workspace shows", () => {
    const state = setup({ vault: true, pdf: false, outcome: false, workspace: false });
    expect(state.showRail()).toBe(false);
  });
});
