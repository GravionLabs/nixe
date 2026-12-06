// @vitest-environment jsdom
import "@angular/compiler";
import { Input, ViewChild, signal } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
  convertFileSrc: (path: string) => `asset://${path}`,
}));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn() }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn(), save: vi.fn() }));
vi.mock("@tauri-apps/plugin-opener", () => ({
  openPath: vi.fn(),
  openUrl: vi.fn(),
  revealItemInDir: vi.fn(),
}));

import { DocumentService } from "../../core/file/document.service";
import { FoldStateService } from "../../core/fold/fold-state.service";
import { HighlightsNoteService } from "../../core/highlights/highlights-note.service";
import { SearchService } from "../../core/index/search.service";
import { MarkdownService } from "../../core/markdown/markdown.service";
import { OutlineService } from "../../core/outline/outline.service";
import { PluginMarkdown } from "../../core/plugins/plugin-markdown";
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

/** A viewer whose render waits in `expandEmbeds` until `release`. */
function setup() {
  let release: () => void = () => {};
  const gate = new Promise<void>((resolve) => (release = resolve));
  const expandEmbeds = vi.fn(() => gate);
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({
    providers: [
      {
        provide: DocumentService,
        useValue: {
          path: signal("/vault/Note.md"),
          content: signal("text\n"),
          wikiRoot: signal(null),
          pendingAnchor: signal(null),
          pendingLine: signal(null),
        },
      },
      { provide: MarkdownService, useValue: { expandEmbeds } },
      { provide: TabsService, useValue: { notice: signal(null), activePdf: signal(null) } },
      {
        provide: WorkspaceService,
        useValue: {
          vaultRoot: signal("/vault"),
          vaultFiles: signal(["Note.md"]),
          extraRoots: signal([]),
        },
      },
      { provide: SettingsService, useValue: { math: signal(false), zoom: signal(100) } },
      { provide: OutlineService, useValue: { topLine: signal(null) } },
      { provide: FoldStateService, useValue: { peek: () => [], set: () => undefined } },
      { provide: HighlightsNoteService, useValue: {} },
      { provide: LinkPreviewService, useValue: {} },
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
      template: `<article #content class="markdown-body"></article>`,
    },
  });
  const child = { load: vi.fn(), unload: vi.fn() };
  const run = vi.fn((_el: HTMLElement, ctx: { addChild(c: typeof child): void }) =>
    ctx.addChild(child),
  );
  TestBed.inject(PluginMarkdown).addPostProcessor("p", run);
  const fixture = TestBed.createComponent(ViewerComponent);
  fixture.componentRef.setInput("html", "<p>text</p>");
  fixture.detectChanges();
  const settle = () => new Promise((resolve) => setTimeout(resolve, 20));
  return { fixture, child, run, expandEmbeds, release, settle };
}

describe("the plugin processors of the viewer", () => {
  beforeAll(() => {
    TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting());
  });

  it("run on the rendered note and their children unload when the viewer closes", async () => {
    const { fixture, child, run, release, settle } = setup();
    release();
    await settle();
    expect(run).toHaveBeenCalledOnce();
    expect(child.load).toHaveBeenCalledOnce();
    fixture.destroy();
    expect(child.unload).toHaveBeenCalledOnce();
  });

  it("do not run when the viewer closes while the render is pending", async () => {
    const { fixture, child, run, expandEmbeds, release, settle } = setup();
    expect(expandEmbeds).toHaveBeenCalledOnce();
    fixture.destroy();
    release();
    await settle();
    expect(run).not.toHaveBeenCalled();
    expect(child.load).not.toHaveBeenCalled();
  });
});
