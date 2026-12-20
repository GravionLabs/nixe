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
function setup(
  processor?: (el: HTMLElement) => unknown,
  { html = "<p>text</p>", folded = [] as number[] } = {},
) {
  let release: () => void = () => {};
  const gate = new Promise<void>((resolve) => (release = resolve));
  const expandEmbeds = vi.fn(() => gate);
  const path = signal("/vault/Note.md");
  const shell = { show: vi.fn() };
  const search = { openWith: vi.fn(), remember: vi.fn() };
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({
    providers: [
      {
        provide: DocumentService,
        useValue: {
          path,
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
      { provide: FoldStateService, useValue: { peek: () => folded, set: () => undefined } },
      { provide: HighlightsNoteService, useValue: {} },
      { provide: LinkPreviewService, useValue: { close: () => undefined } },
      { provide: ShellService, useValue: shell },
      { provide: SearchService, useValue: search },
      { provide: VaultOpsService, useValue: {} },
      { provide: WorkspacesService, useValue: {} },
    ],
  });
  TestBed.overrideComponent(ViewerComponent, {
    set: {
      imports: [],
      templateUrl: undefined,
      styleUrl: undefined,
      template: `<article #content class="markdown-body" (click)="onClick($event)"></article>`,
    },
  });
  const child = { load: vi.fn(), unload: vi.fn() };
  const run = vi.fn((_el: HTMLElement, ctx: { addChild(c: typeof child): void }) =>
    ctx.addChild(child),
  );
  const plugins = TestBed.inject(PluginMarkdown);
  const undo = plugins.addPostProcessor("p", processor ?? run);
  const fixture = TestBed.createComponent(ViewerComponent);
  fixture.componentRef.setInput("html", html);
  fixture.detectChanges();
  const article = (fixture.nativeElement as HTMLElement).querySelector("article")!;
  const openOther = () => {
    path.set("/vault/Other.md");
    fixture.componentRef.setInput("html", "<p>other</p>");
    fixture.detectChanges();
  };
  const settle = () => new Promise((resolve) => setTimeout(resolve, 20));
  return {
    fixture,
    article,
    child,
    run,
    expandEmbeds,
    release,
    settle,
    undo,
    openOther,
    search,
  };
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

  it("get the path of the note relative to the vault", async () => {
    const { run, release, settle } = setup();
    release();
    await settle();
    expect(run.mock.calls[0]?.[1]).toMatchObject({ sourcePath: "Note.md" });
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

  it.each(["disable", "another note"] as const)(
    "leave no class, listener or late output behind after %s",
    async (how) => {
      let finish: () => void = () => {};
      const gate = new Promise<void>((resolve) => (finish = resolve));
      const click = vi.fn();
      let first = true;
      const { fixture, article, release, settle, undo, openOther } = setup(async (el) => {
        if (!first) return;
        first = false;
        el.classList.add("from-plugin");
        el.addEventListener("click", click);
        await gate;
        el.append("late output");
      });
      release();
      await settle();
      expect(article.querySelector(".from-plugin")).not.toBeNull();
      if (how === "disable") {
        undo();
        fixture.detectChanges();
      } else openOther();
      finish();
      await settle();
      article.querySelector("p")!.click();
      article.click();
      expect(click).not.toHaveBeenCalled();
      expect(article.classList.contains("from-plugin")).toBe(false);
      expect(article.querySelector(".from-plugin")).toBeNull();
      expect(article.textContent).not.toContain("late output");
    },
  );

  it("keep the blocks of the note foldable and drop their element with the last one", async () => {
    const { fixture, article, release, settle, undo } = setup(undefined, {
      html: `<h1 data-line="0">T</h1><p data-line="2">text</p>`,
      folded: [1],
    });
    release();
    await settle();
    expect(article.querySelector(".note-render > p.fold-hidden")).not.toBeNull();
    undo();
    fixture.detectChanges();
    await settle();
    expect(article.querySelector(".note-render")).toBeNull();
    expect(article.querySelector(":scope > p.fold-hidden")).not.toBeNull();
  });

  it("searches a clicked tag and remembers the query (#1224)", async () => {
    const { article, release, settle, search } = setup(undefined, {
      html: `<p><a class="tag" data-tag="idea">#idea</a></p>`,
    });
    release();
    await settle();
    article.querySelector<HTMLAnchorElement>("a.tag")!.click();
    await settle();
    expect(search.openWith).toHaveBeenCalledWith("tag:#idea");
    expect(search.remember).toHaveBeenCalledWith("tag:#idea");
  });
});
