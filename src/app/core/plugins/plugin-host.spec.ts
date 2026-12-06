// @vitest-environment jsdom
import { readFileSync } from "node:fs";

import { signal } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { history, undo } from "@codemirror/commands";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

import { LinkPasteService } from "../../features/links/link-paste.service";
import { CommandRegistry } from "../commands/command-registry";
import { PaletteService } from "../commands/palette.service";
import { EditorService } from "../editor/editor.service";
import { DocumentService } from "../file/document.service";
import { SearchService } from "../index/search.service";
import { NewLinkService } from "../links/new-link.service";
import { OutlineService } from "../outline/outline.service";
import { ShellService } from "../shell/shell.service";
import { SwitcherService } from "../switcher/switcher.service";
import { TabsService } from "../tabs/tabs.service";
import { TemplateService } from "../templates/template.service";
import { RecentPickerService } from "../workspace/recent-picker.service";
import { VaultOpsService } from "../workspace/vault-ops.service";
import { WorkspaceService } from "../workspace/workspace.service";
import { PluginHost } from "./plugin-host";

const FIXTURE = "fixtures/plugins/number-headings-obsidian";
const manifest: unknown = JSON.parse(readFileSync(`${FIXTURE}/manifest.json`, "utf8"));
const mainJs = readFileSync(`${FIXTURE}/main.js`, "utf8");

const DEMO = { id: "demo", name: "Demo", version: "1.0.0" };
/** A `main.js` whose plugin runs `body` in `onload`. */
const plugin = (body: string) =>
  `const o = require("obsidian"); module.exports = class extends o.Plugin { async onload() { ${body} } };`;

describe("PluginHost", () => {
  const path = signal<string | null>(null);
  let view: EditorView | null = null;
  let host: PluginHost;
  let registry: CommandRegistry;

  beforeAll(() => {
    TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting());
  });

  beforeEach(() => {
    // Number Headings starts an interval in onload.
    vi.useFakeTimers();
    vi.spyOn(console, "info").mockImplementation(() => {});
    path.set(null);
    view = null;
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        { provide: DocumentService, useValue: { path } },
        { provide: EditorService, useValue: { handle: { view: () => view } } },
        ...[
          LinkPasteService,
          NewLinkService,
          OutlineService,
          RecentPickerService,
          SearchService,
          ShellService,
          SwitcherService,
          TabsService,
          TemplateService,
          VaultOpsService,
          WorkspaceService,
        ].map((provide) => ({ provide, useValue: {} })),
      ],
    });
    host = TestBed.inject(PluginHost);
    registry = TestBed.inject(CommandRegistry);
  });

  afterEach(() => {
    view?.destroy();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  describe("Number Headings, unchanged", () => {
    beforeEach(() => host.load(manifest, mainJs));

    const paletteTitles = () => {
      const palette = TestBed.inject(PaletteService);
      palette.open(">");
      return palette.items().map((i) => (i.kind === "command" ? i.command.title : i.kind));
    };

    it("registers its commands", () => {
      expect(registry.all().map((c) => c.id)).toEqual([
        "number-headings-obsidian:number-headings-with-options",
        "number-headings-obsidian:number-headings",
        "number-headings-obsidian:remove-number-headings",
        "number-headings-obsidian:save-settings-to-front-matter",
      ]);
    });

    it("shows them in the palette while a note is open", () => {
      path.set("/v/Note.md");
      expect(paletteTitles()).toEqual([
        "Number Headings: Number all headings in document",
        "Number Headings: Number all headings in document (and show options)",
        "Number Headings: Remove numbering from all headings in document",
        "Number Headings: Save settings to front matter",
      ]);
    });

    it.each([null, "/v/Book.epub"])("hides them in the palette with %s open", (open) => {
      path.set(open);
      expect(paletteTitles()).toEqual([]);
    });

    it("runs its commands and its interval without an editor", () => {
      path.set("/v/Note.md");
      for (const { id } of registry.all()) expect(registry.execute(id), id).toBe(true);
      expect(() => vi.advanceTimersByTime(30_000)).not.toThrow();
    });

    it("lists the API it touched that is not mapped", () => {
      path.set("/v/Note.md");
      for (const { id } of registry.all()) registry.execute(id);
      expect(host.unmapped("number-headings-obsidian")).toEqual([
        "Plugin.addSettingTab",
        "Plugin.loadData",
        "Plugin.registerInterval",
        "app.metadataCache",
        "app.metadataCache.getFileCache",
        "app.workspace.getActiveFile",
        "obsidian.Modal",
        "obsidian.PluginSettingTab",
      ]);
    });
  });

  it("runs a command with a plain callback", async () => {
    await host.load(
      DEMO,
      plugin(`globalThis.demoRuns = 0;
        this.addCommand({ id: "run", name: "Run", callback: () => { globalThis.demoRuns++; } });`),
    );
    expect(registry.execute("demo:run")).toBe(true);
    expect((globalThis as { demoRuns?: number }).demoRuns).toBe(1);
  });

  it("takes the default export of an ES module build", async () => {
    await host.load(
      DEMO,
      `const o = require("obsidian"); exports.default = class extends o.Plugin {
        onload() { this.addCommand({ id: "run", name: "Run", callback() {} }); } };`,
    );
    expect(registry.get("demo:run")?.title).toBe("Demo: Run");
  });

  it("hides a command whose check fails", async () => {
    await host.load(
      DEMO,
      plugin(
        `this.addCommand({ id: "bad", name: "Bad", checkCallback() { throw new Error("no"); } });`,
      ),
    );
    expect(registry.available()).toEqual([]);
  });

  describe("editor commands", () => {
    const open = (doc: string) => {
      path.set("/v/Note.md");
      view = new EditorView({ state: EditorState.create({ doc, extensions: [history()] }) });
    };
    const ids = () => registry.available().map((c) => c.id);

    it("runs editorCallback with the editor and the view, as one undo step", async () => {
      await host.load(
        DEMO,
        plugin(`this.addCommand({ id: "e", name: "E", editorCallback: (editor, view) => {
          editor.replaceRange(view.file.path, { line: 0, ch: 0 });
          editor.replaceRange("!", { line: 1, ch: 0 });
        } });`),
      );
      open("a\nb");
      expect(registry.execute("demo:e")).toBe(true);
      expect(view!.state.doc.toString()).toBe("/v/Note.mda\n!b");
      undo(view!);
      expect(view!.state.doc.toString()).toBe("a\nb");
    });

    it("reads with getLine, getRange and lastLine and changes with replaceRange and transaction", async () => {
      await host.load(
        DEMO,
        plugin(`this.addCommand({ id: "t", name: "T", editorCallback: (editor) => {
          const last = editor.lastLine();
          const tail = editor.getLine(last);
          const head = editor.getRange({ line: 0, ch: 0 }, { line: 0, ch: 5 });
          editor.replaceRange(head.toUpperCase(), { line: 0, ch: 0 }, { line: 0, ch: 5 });
          editor.transaction({ changes: [
            { from: { line: last, ch: 0 }, to: { line: last, ch: tail.length }, text: "end" },
            { from: { line: 1, ch: 0 }, text: "- " },
          ] });
        } });`),
      );
      open("hello\nmid\ntail");
      registry.execute("demo:t");
      expect(view!.state.doc.toString()).toBe("HELLO\n- mid\nend");
      undo(view!);
      expect(view!.state.doc.toString()).toBe("hello\nmid\ntail");
    });

    it("makes the edits of callback and checkCallback one undo step", async () => {
      await host.load(
        DEMO,
        plugin(`const edit = () => {
          const editor = this.app.workspace.getActiveViewOfType(o.MarkdownView).editor;
          editor.replaceRange("x", { line: 0, ch: 0 });
          editor.replaceRange("y", { line: 1, ch: 0 });
        };
        this.addCommand({ id: "cb", name: "Cb", callback: edit });
        this.addCommand({ id: "ck", name: "Ck", checkCallback: (checking) => { if (!checking) edit(); return true; } });`),
      );
      for (const id of ["demo:cb", "demo:ck"]) {
        open("a\nb");
        registry.execute(id);
        expect(view!.state.doc.toString()).toBe("xa\nyb");
        undo(view!);
        expect(view!.state.doc.toString()).toBe("a\nb");
      }
    });

    it("hides editor commands when no editor is active", async () => {
      await host.load(
        DEMO,
        plugin(`this.addCommand({ id: "e", name: "E", editorCallback() {} });
          this.addCommand({ id: "c", name: "C", editorCheckCallback: () => true });
          this.addCommand({ id: "p", name: "P", callback() {} });`),
      );
      expect(ids()).toEqual(["demo:p"]);
      path.set("/v/Note.md");
      expect(ids()).toEqual(["demo:p"]);
      open("a");
      expect(ids()).toEqual(["demo:e", "demo:c", "demo:p"]);
      path.set("/v/Book.epub");
      expect(ids()).toEqual(["demo:p"]);
      expect(registry.execute("demo:e")).toBe(false);
    });

    it("asks editorCheckCallback and runs it with checking false", async () => {
      await host.load(
        DEMO,
        plugin(`this.addCommand({ id: "c", name: "C", editorCheckCallback: (checking, editor) => {
          if (editor.getValue() === "") return false;
          if (!checking) editor.setValue(editor.getValue().toUpperCase());
          return true;
        } });
        this.addCommand({ id: "bad", name: "Bad", editorCheckCallback() { throw new Error("no"); } });`),
      );
      open("");
      expect(ids()).toEqual([]);
      view!.dispatch({ changes: { from: 0, insert: "abc" } });
      expect(ids()).toEqual(["demo:c"]);
      registry.execute("demo:c");
      expect(view!.state.doc.toString()).toBe("ABC");
    });

    it("gives MarkdownView.editor to a plugin that asks the workspace", async () => {
      await host.load(
        DEMO,
        plugin(`this.addCommand({ id: "w", name: "W", callback: () => {
          const view = this.app.workspace.getActiveViewOfType(o.MarkdownView);
          view?.editor?.replaceSelection("x");
        } });`),
      );
      open("a");
      registry.execute("demo:w");
      expect(view!.state.doc.toString()).toBe("xa");
    });
  });

  it("removes the commands of a plugin whose onload fails, which can be loaded again", async () => {
    const add = `this.addCommand({ id: "run", name: "Run", callback() {} });`;
    await expect(host.load(DEMO, plugin(`${add} throw new Error("boom");`))).rejects.toThrow(
      "boom",
    );
    expect(registry.all()).toEqual([]);
    await host.load(DEMO, plugin(add));
    expect(registry.all()).toHaveLength(1);
  });

  it("refuses a plugin that is already loaded", async () => {
    await host.load(DEMO, plugin(""));
    await expect(host.load(DEMO, plugin(""))).rejects.toThrow("already loaded");
  });

  it.each([{}, { ...DEMO, id: "a:b" }, { ...DEMO, name: "" }])(
    "refuses the manifest %j",
    async (bad) => {
      await expect(host.load(bad, plugin(""))).rejects.toThrow('"path"');
    },
  );

  it("refuses other modules than obsidian", async () => {
    await expect(host.load(DEMO, `require("fs");`)).rejects.toThrow('"fs" is not available');
  });

  it("refuses a main.js without a Plugin class", async () => {
    await expect(host.load(DEMO, `module.exports = {};`)).rejects.toThrow("exports no Plugin");
  });
});
