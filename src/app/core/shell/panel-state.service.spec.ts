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

function setup(opts: { vault: boolean; pdf: boolean; outcome: boolean }) {
  TestBed.configureTestingModule({
    providers: [
      { provide: DocumentService, useValue: { path: signal("a.md") } },
      { provide: WorkspaceService, useValue: { vaultRoot: signal(opts.vault ? "/v" : null) } },
      {
        provide: SettingsService,
        useValue: { panelOpen: signal(true), panelTab: signal("links") },
      },
      { provide: ScriptsService, useValue: { outcome: signal(opts.outcome ? {} : null) } },
      {
        provide: TabsService,
        useValue: {
          activePdf: signal(opts.pdf ? {} : null),
          showWorkspace: signal(true),
        },
      },
    ],
  });
  return TestBed.inject(PanelStateService);
}

describe("PanelStateService.views", () => {
  beforeAll(() => {
    TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting());
  });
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
