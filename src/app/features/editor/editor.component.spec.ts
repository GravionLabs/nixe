// @vitest-environment jsdom
import { EditorSelection } from "@codemirror/state";
import "@angular/compiler";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { ViewChild, signal } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { HxMessageService } from "@gravionlabs/helix-ui";
import { beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(), convertFileSrc: (p: string) => p }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn() }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ ask: vi.fn(), open: vi.fn(), save: vi.fn() }));
vi.mock("@tauri-apps/plugin-opener", () => ({ openPath: vi.fn(), openUrl: vi.fn() }));

import { invoke } from "@tauri-apps/api/core";
import { EditorService } from "../../core/editor/editor.service";
import { DocumentService } from "../../core/file/document.service";
import { FoldStateService } from "../../core/fold/fold-state.service";
import { MarkdownService } from "../../core/markdown/markdown.service";
import { OutlineService } from "../../core/outline/outline.service";
import { PluginMarkdown } from "../../core/plugins/plugin-markdown";
import { LinkPreviewService } from "../../core/preview/link-preview.service";
import { SettingsService } from "../../core/settings/settings.service";
import { CloseCoordinatorService } from "../../core/shell/close-coordinator.service";
import { TabsService } from "../../core/tabs/tabs.service";
import { VaultOpsService } from "../../core/workspace/vault-ops.service";
import { WorkspaceService } from "../../core/workspace/workspace.service";
import { WorkspacesService } from "../../core/workspace/workspaces.service";
import { EditorComponent } from "./editor.component";
import { EditorView } from "@codemirror/view";

// The bar is checked on the template itself.
const html = readFileSync(resolve(__dirname, "editor.component.html"), "utf8");
const bar = html.slice(html.indexOf('<div class="bar"'), html.indexOf("</div>") + 6);

describe("external change bar (template)", () => {
  it("is an alert", () => {
    expect(bar).toContain('role="alert"');
  });

  it("has Reload, Keep mine and Compare as buttons in reading order", () => {
    const labels = [...bar.matchAll(/<button[^>]*>([^<]+)<\/button>/g)].map((m) => m[1].trim());
    expect(labels).toEqual(["Reload", "Keep mine", "Compare"]);
    expect(bar).not.toMatch(/tabindex/i);
  });

  it("says what each choice does", () => {
    const text = bar.replace(/<[^>]+>/g, "").replace(/\s+/g, " ");
    expect(text).toContain("Reload discards your unsaved edits.");
    expect(text).toContain("Keep mine replaces the version on disk with your next save.");
  });

  it("opens the compare dialog with the same two choices", () => {
    expect(bar).toContain('(click)="compare()"');
    expect(html).toContain("<app-external-compare");
    // An empty editor text is falsy: the dialog must test for null, not truthiness.
    expect(html).toContain("@if (comparing() !== null)");
    expect(html).toContain('(reload)="chooseReload()"');
    expect(html).toContain('(keep)="chooseKeep()"');
  });
});

// The specs compile with JIT, which does not register signal queries: declare the host, as the
// compiler of the app does.
ViewChild("host", { isSignal: true } as ViewChild)(EditorComponent.prototype, "host");

/** An editor of `/v/x.md` whose UTF-8 check answers when the test says so. */
function mount(
  given: { path?: string; workspace?: object; workspaces?: object; ops?: object } = {},
) {
  let answer: (utf8: boolean) => void = () => undefined;
  const asked = vi.fn();
  let check: Promise<boolean> | undefined;
  vi.mocked(invoke).mockImplementation((command: string) => {
    if (command !== "is_utf8_file") return Promise.resolve(undefined);
    asked();
    check = new Promise<boolean>((done) => (answer = done));
    return check;
  });
  const outline = { editorText: signal<string | null>(null), topLine: signal(null) };
  const preview = { close: vi.fn() };
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({
    providers: [
      {
        provide: DocumentService,
        useValue: {
          path: signal(given.path ?? "/v/x.md"),
          content: signal("text"),
          missing: signal(false),
          pendingLine: signal(null),
          pendingAnchor: signal(null),
          wikiRoot: signal(null),
        },
      },
      {
        provide: EditorService,
        useValue: {
          blocked: signal(false),
          multipleSelections: signal(false),
          editing: signal(true),
          source: signal(true),
          unsaved: signal(false),
          stats: signal(null),
          startLine: signal(null),
        },
      },
      {
        provide: SettingsService,
        useValue: {
          dark: signal(false),
          zoom: signal(100),
          wrapCode: signal(false),
          autoPair: signal(true),
          lineNumbers: signal(false),
          formattingToolbox: signal(false),
          propertiesDisplay: signal("visible"),
        },
      },
      { provide: OutlineService, useValue: outline },
      { provide: LinkPreviewService, useValue: preview },
      { provide: PluginMarkdown, useValue: { version: signal(0) } },
      { provide: MarkdownService, useValue: {} },
      { provide: CloseCoordinatorService, useValue: { register: () => () => undefined } },
      { provide: FoldStateService, useValue: { linesOf: async () => [] } },
      { provide: HxMessageService, useValue: {} },
      { provide: TabsService, useValue: {} },
      { provide: WorkspaceService, useValue: given.workspace ?? {} },
      { provide: WorkspacesService, useValue: given.workspaces ?? {} },
      { provide: VaultOpsService, useValue: given.ops ?? {} },
    ],
  });
  TestBed.overrideComponent(EditorComponent, {
    set: {
      imports: [],
      templateUrl: undefined,
      styleUrl: undefined,
      template: `<div #host></div>`,
    },
  });
  const fixture = TestBed.createComponent(EditorComponent);
  fixture.detectChanges();
  return {
    fixture,
    path: TestBed.inject(DocumentService).path,
    outline,
    preview,
    asked,
    answer: async (utf8: boolean) => {
      answer(utf8);
      // The editor subscribed first, so it has gone on when this returns.
      await check;
    },
  };
}

describe("EditorComponent destroy", () => {
  beforeAll(() => {
    TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting());
  });

  it("builds no editor when the note is checked only after the editor is gone", async () => {
    const { fixture, outline, asked, answer } = mount();
    await vi.waitFor(() => expect(asked).toHaveBeenCalled());
    fixture.destroy();
    await answer(true);
    expect((fixture.nativeElement as HTMLElement).querySelector(".cm-editor")).toBeNull();
    expect(outline.editorText()).toBeNull();
  });

  it("closes the link preview", () => {
    const { fixture, preview } = mount();
    fixture.destroy();
    expect(preview.close).toHaveBeenCalled();
  });
});

describe("EditorComponent find", () => {
  it("opens one search panel with the focus in its field (#1870)", async () => {
    const { fixture, asked, answer } = mount({ path: "/v/Ideas.md" });
    const editor = TestBed.inject(EditorService);
    const el = fixture.nativeElement as HTMLElement;
    document.body.append(el);
    await vi.waitFor(() => expect(asked).toHaveBeenCalled());
    // Before the note is there, there is nothing to search.
    editor.handle!.find!();
    expect(el.querySelector(".cm-search")).toBeNull();
    await answer(true);
    await vi.waitFor(() => expect(el.querySelector(".cm-content")).not.toBeNull());

    editor.handle!.find!();
    const field = el.querySelector<HTMLInputElement>(".cm-search input[name=search]")!;
    expect(document.activeElement).toBe(field);

    // Mod+F in the editor runs the keymap and then the command: still one panel.
    el.querySelector<HTMLElement>(".cm-content")!.focus();
    editor.handle!.find!();
    expect(el.querySelectorAll(".cm-search")).toHaveLength(1);
    expect(document.activeElement).toBe(field);
    fixture.destroy();
    el.remove();
  });
});

describe("EditorComponent name of the text field", () => {
  it("follows the note after a tab change and a rename", async () => {
    const { fixture, path, asked, answer } = mount({ path: "/v/Ideas.md" });
    const name = () =>
      (fixture.nativeElement as HTMLElement)
        .querySelector(".cm-content")
        ?.getAttribute("aria-label");
    const open = async (next: string, checks: number) => {
      path.set(next);
      fixture.detectChanges();
      await vi.waitFor(() => expect(asked).toHaveBeenCalledTimes(checks));
      await answer(true);
    };
    await open("/v/Ideas.md", 1);
    await vi.waitFor(() => expect(name()).toBe("Note Ideas"));
    await open("/v/other/Plans.md", 2); // another tab
    await vi.waitFor(() => expect(name()).toBe("Note Plans"));
    await open("/v/other/Goals.md", 3); // the same note, renamed
    await vi.waitFor(() => expect(name()).toBe("Note Goals"));
    fixture.destroy();
  });
});

describe("EditorComponent with several cursors", () => {
  it("says so and pastes an attached file at every cursor", async () => {
    const { fixture, asked, answer } = mount({
      path: "/v/x.md",
      workspace: {
        reloadTree: async () => undefined,
        vaultFiles: signal(["a.png"]),
        vaultRoot: signal("/v"),
      },
    });
    const editor = TestBed.inject(EditorService);
    await vi.waitFor(() => expect(asked).toHaveBeenCalled());
    await answer(true);
    const view = await vi.waitFor(() => {
      const found = editor.handle!.view!();
      expect(found).not.toBeNull();
      return found!;
    });
    view.dispatch({
      selection: EditorSelection.create([EditorSelection.cursor(0), EditorSelection.cursor(4)]),
    });
    expect(editor.multipleSelections()).toBe(true);

    vi.mocked(invoke).mockResolvedValue({ paths: ["a.png"], warning: null });
    await editor.handle!.attachPaths(["/tmp/a.png"]);
    expect(view.state.doc.toString()).toBe("![[a.png]]text![[a.png]]");
    // The autosave takes the edit like any other.
    expect(editor.unsaved()).toBe(true);

    fixture.destroy();
    expect(editor.multipleSelections()).toBe(false);
  });
});

describe("EditorComponent auto-pairing", () => {
  it("follows the setting in the open note", async () => {
    const { fixture, asked, answer } = mount({ path: "/v/Ideas.md" });
    const el = fixture.nativeElement as HTMLElement;
    await vi.waitFor(() => expect(asked).toHaveBeenCalled());
    await answer(true);
    await vi.waitFor(() => expect(el.querySelector(".cm-content")).not.toBeNull());
    const view = EditorView.findFromDOM(el.querySelector<HTMLElement>(".cm-editor")!)!;
    const paired = () =>
      view.state.languageDataAt<{ brackets: string[] }>("closeBrackets", 0)[0]!.brackets.length > 0;
    const setting = TestBed.inject(SettingsService).autoPair;
    expect(paired()).toBe(true);
    setting.set(false);
    expect(paired()).toBe(false);
    setting.set(true);
    expect(paired()).toBe(true);
    fixture.destroy();
  });
});

describe("EditorComponent line numbers", () => {
  it("are off by default and follow the setting in the open note", async () => {
    const { fixture, asked, answer } = mount({ path: "/v/Ideas.md" });
    const el = fixture.nativeElement as HTMLElement;
    await vi.waitFor(() => expect(asked).toHaveBeenCalled());
    await answer(true);
    await vi.waitFor(() => expect(el.querySelector(".cm-content")).not.toBeNull());
    const gutter = () => el.querySelector(".cm-lineNumbers");
    const setting = TestBed.inject(SettingsService).lineNumbers;
    expect(gutter()).toBeNull();
    setting.set(true);
    TestBed.tick();
    // Left of the fold arrows.
    expect(gutter()?.nextElementSibling?.classList).toContain("cm-foldGutter");
    setting.set(false);
    TestBed.tick();
    expect(gutter()).toBeNull();
    fixture.destroy();
  });
});

describe("EditorComponent relative wikilinks", () => {
  function inFolder(files: string[]) {
    const createNoteForLink = vi.fn(async () => null);
    const { fixture } = mount({
      path: "/v/a/b/x.md",
      workspace: { vaultRoot: signal("/v"), vaultFiles: signal(files) },
      workspaces: { resolveLink: async () => undefined },
      ops: { createNoteForLink },
    });
    return { editor: fixture.componentInstance, createNoteForLink };
  }

  it("passes the open note on when it creates the missing note", async () => {
    const { editor, createNoteForLink } = inFolder([]);
    // The editor of the note is not built here: stand in for its session.
    editor["session"] = { path: "/v/a/b/x.md" } as never;
    vi.spyOn(editor as unknown as { settle(): Promise<void> }, "settle").mockResolvedValue();
    await editor["openWikilink"]("../New", false);
    editor["session"] = null;
    expect(createNoteForLink).toHaveBeenCalledWith("../New", "/v/a/b/x.md");
  });

  it("offers the headings of the note that a relative link leads to", async () => {
    const { editor } = inFolder(["a/Note.md", "Note.md"]);
    vi.mocked(invoke).mockImplementation((_, args) =>
      Promise.resolve((args as { path: string }).path === "/v/a/Note.md" ? "# Here" : "# Else"),
    );
    const found = await editor["completionData"].headings("../Note", "");
    expect(found.map((h) => h.text)).toEqual(["Here"]);
  });
});
