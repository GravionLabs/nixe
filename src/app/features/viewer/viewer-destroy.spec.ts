// @vitest-environment jsdom
// What the viewer gives back when it goes, and a link the system cannot open (#1656).
import "@angular/compiler";
import { Input, ViewChild, signal } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(), convertFileSrc: (p: string) => p }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn() }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn(), save: vi.fn() }));
vi.mock("@tauri-apps/plugin-opener", () => ({
  openPath: vi.fn(),
  openUrl: vi.fn(),
  revealItemInDir: vi.fn(),
}));

import { openUrl } from "@tauri-apps/plugin-opener";
import { DocumentService } from "../../core/file/document.service";
import { FoldStateService } from "../../core/fold/fold-state.service";
import { SearchService } from "../../core/index/search.service";
import { OutlineService } from "../../core/outline/outline.service";
import { LinkPreviewService } from "../../core/preview/link-preview.service";
import { SettingsService } from "../../core/settings/settings.service";
import { ShellService } from "../../core/shell/shell.service";
import { TabsService } from "../../core/tabs/tabs.service";
import { VaultOpsService } from "../../core/workspace/vault-ops.service";
import { WorkspaceService } from "../../core/workspace/workspace.service";
import { WorkspacesService } from "../../core/workspace/workspaces.service";
import { ViewerComponent } from "./viewer.component";

// The specs compile with JIT, which does not register signal inputs and queries.
Input({ isSignal: true } as Input)(ViewerComponent.prototype, "html");
ViewChild("content", { isSignal: true } as ViewChild)(ViewerComponent.prototype, "content");
ViewChild("dialogContent", { isSignal: true } as ViewChild)(
  ViewerComponent.prototype,
  "dialogContent",
);

function mount() {
  const preview = { close: vi.fn(), hover: vi.fn(), leave: vi.fn() };
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({
    providers: [
      {
        provide: DocumentService,
        useValue: {
          path: signal(null),
          content: signal(""),
          wikiRoot: signal(null),
          pendingAnchor: signal(null),
          pendingLine: signal(null),
        },
      },
      { provide: LinkPreviewService, useValue: preview },
      { provide: SettingsService, useValue: { math: signal(false), zoom: signal(100) } },
      { provide: OutlineService, useValue: { topLine: signal(null) } },
      {
        provide: WorkspaceService,
        useValue: { vaultRoot: signal(null), vaultFiles: signal(null) },
      },
      { provide: FoldStateService, useValue: {} },
      { provide: TabsService, useValue: {} },
      { provide: ShellService, useValue: {} },
      { provide: SearchService, useValue: {} },
      { provide: VaultOpsService, useValue: {} },
      { provide: WorkspacesService, useValue: {} },
    ],
  });
  TestBed.overrideComponent(ViewerComponent, {
    set: {
      imports: [],
      templateUrl: undefined,
      styleUrl: undefined,
      template: `<article #content (click)="onClick($event)"></article><div #dialogContent></div>`,
    },
  });
  const fixture = TestBed.createComponent(ViewerComponent);
  fixture.componentRef.setInput(
    "html",
    `<img data-zoomable src="a.png"><a href="https://example.org/">site</a>`,
  );
  fixture.detectChanges();
  const el = fixture.nativeElement as HTMLElement;
  return { fixture, el, preview };
}

describe("ViewerComponent cleanup", () => {
  beforeAll(() => {
    TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting());
  });
  afterEach(() => vi.restoreAllMocks());

  it("takes the keydown listener of the zoom dialog off the document", async () => {
    const added = vi.spyOn(document, "addEventListener");
    const removed = vi.spyOn(document, "removeEventListener");
    const { fixture, el } = mount();
    el.querySelector("img")!.click();
    // The click is handled after the copy check.
    const listener = await vi.waitFor(() => {
      const call = added.mock.calls.find(([type]) => type === "keydown");
      expect(call).toBeDefined();
      return call![1];
    });
    fixture.destroy();
    expect(removed).toHaveBeenCalledWith("keydown", listener);
  });

  it("closes the link preview", () => {
    const { fixture, preview } = mount();
    fixture.destroy();
    expect(preview.close).toHaveBeenCalled();
  });

  it("shows why a web link could not be opened", async () => {
    vi.mocked(openUrl).mockRejectedValueOnce("no browser");
    const { fixture, el } = mount();
    const notices: string[] = [];
    fixture.componentInstance.notify.subscribe((m) => notices.push(m));
    const link = el.querySelector("a")!;
    await fixture.componentInstance.onClick({
      target: link,
      preventDefault: () => undefined,
    } as unknown as MouseEvent);
    expect(notices).toEqual(["no browser"]);
  });
});
