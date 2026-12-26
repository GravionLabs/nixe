// @vitest-environment jsdom
import { readFileSync } from "node:fs";

import { computed, signal } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { history, undo } from "@codemirror/commands";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

import { invoke } from "@tauri-apps/api/core";

import { LinkPasteService } from "../../features/links/link-paste.service";
import { CommandRegistry } from "../commands/command-registry";
import { PaletteService } from "../commands/palette.service";
import { DailyService } from "../daily/daily.service";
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
import { PluginFailures } from "./plugin-failures";
import { enablePlugin, providePluginCodeStand, reloadPlugin } from "../../../testing/plugin-code";
import { PluginHost } from "./plugin-host";
import { PluginModals } from "./plugin-modals";
import { PluginMarkdown } from "./plugin-markdown";

const FIXTURE = "fixtures/plugins/number-headings-obsidian";
const manifest: unknown = JSON.parse(readFileSync(`${FIXTURE}/manifest.json`, "utf8"));
const mainJs = readFileSync(`${FIXTURE}/main.js`, "utf8");

const DEMO = { id: "demo", name: "Demo", version: "1.0.0" };
/** A `main.js` whose plugin runs `body` in `onload`. */
const plugin = (body: string) =>
  `const o = require("obsidian"); module.exports = class extends o.Plugin { async onload() { ${body} } };`;

describe("PluginHost", () => {
  const path = signal<string | null>(null);
  const vaultRoot = signal<string | null>(null);
  const vaultFiles = signal<readonly string[] | null>(null);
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
        providePluginCodeStand(),
        { provide: DocumentService, useValue: { path } },
        {
          provide: DailyService,
          useValue: { config: () => Promise.resolve({ folder: "", format: "", template: "" }) },
        },
        { provide: EditorService, useValue: { handle: { view: () => view } } },
        ...[
          LinkPasteService,
          NewLinkService,
          OutlineService,
          RecentPickerService,
          SearchService,
          ShellService,
          SwitcherService,
          TemplateService,
          VaultOpsService,
        ].map((provide) => ({ provide, useValue: {} })),
        {
          provide: TabsService,
          useValue: { activeTab: () => ({ doc: { path }, view: () => null }), tabsOf: () => [] },
        },
        { provide: WorkspaceService, useValue: { vaultRoot, vaultFiles } },
      ],
    });
    host = TestBed.inject(PluginHost);
    registry = TestBed.inject(CommandRegistry);
  });

  afterEach(() => {
    view?.destroy();
    vaultRoot.set(null);
    vaultFiles.set(null);
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  describe("Number Headings, unchanged", () => {
    beforeEach(() => enablePlugin(manifest, mainJs));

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

    it("touches no API that is not mapped", () => {
      path.set("/v/Note.md");
      for (const { id } of registry.all()) registry.execute(id);
      expect(host.unmapped("number-headings-obsidian")).toEqual([]);
    });
  });

  describe("unmapped API (#1985)", () => {
    const LATER = plugin(`
      this.app.early;
      this.addCommand({ id: "run", name: "Run", callback: () => this.app.later });
      this.addCommand({ id: "check", name: "Check", checkCallback: () => !!this.app.checked });
    `);
    /** The host tells its readers in a microtask. */
    const told = () => Promise.resolve();

    it("follows a name touched later, by a command", async () => {
      await enablePlugin(DEMO, LATER);
      const names = TestBed.runInInjectionContext(() => computed(() => host.unmapped("demo")));
      await told();
      expect(names()).toEqual(["app.early"]);
      registry.execute("demo:run");
      await told();
      expect(names()).toEqual(["app.early", "app.later"]);
    });

    it("records a name touched while a computed runs, as the palette asks a command", async () => {
      await enablePlugin(DEMO, LATER);
      const listed = computed(() => registry.all().filter((c) => c.when?.() ?? true).length);
      const names = computed(() => host.unmapped("demo"));
      await told();
      expect(names()).toEqual(["app.early"]);
      expect(listed()).toBeGreaterThan(0);
      await told();
      expect(names()).toEqual(["app.checked", "app.early"]);
    });

    it("starts over with a new run", async () => {
      await enablePlugin(DEMO, LATER);
      registry.execute("demo:run");
      await reloadPlugin(DEMO, plugin("this.app.other;"));
      expect(host.unmapped("demo")).toEqual(["app.other"]);
    });

    it("keeps the names of a plugin whose onload fails: it is still enabled", async () => {
      await expect(
        enablePlugin(DEMO, plugin(`this.app.missing; throw new Error("boom");`)),
      ).rejects.toThrow("boom");
      expect(host.unmapped("demo")).toEqual(["app.missing"]);
    });
  });

  describe("Number Headings, numbering", () => {
    /** Opens a note whose text the vault has on disk and in the editor, with its cache read. */
    const open = async (doc: string) => {
      vaultRoot.set("/v");
      vaultFiles.set(["Note.md"]);
      vi.mocked(invoke).mockImplementation(async (command: string) =>
        command === "read_vault_file" ? doc : undefined,
      );
      path.set("/v/Note.md");
      view = new EditorView({ state: EditorState.create({ doc, extensions: [history()] }) });
      await enablePlugin(manifest, mainJs);
      // The vault reads its notes in the background; the cache is warm when they are read.
      TestBed.flushEffects();
      for (let i = 0; i < 60; i++) await Promise.resolve();
    };
    const run = (id: string) => registry.execute(`number-headings-obsidian:${id}`);
    const text = () => view?.state.doc.toString();

    it("numbers the headings of the open note with the default settings", async () => {
      await open("# A\n\n## B\n");
      expect(run("number-headings")).toBe(true);
      expect(text()).toBe("# 1 A\n\n## 1.1 B\n");
      expect(host.unmapped("number-headings-obsidian")).not.toContain(
        "obsidian.parseFrontMatterEntry",
      );
    });

    it("removes the numbers again", async () => {
      await open("# 1 A\n\n## 1.1 B\n");
      expect(run("remove-number-headings")).toBe(true);
      expect(text()).toBe("# A\n\n## B\n");
    });

    it("takes the settings of the front matter", async () => {
      await open("---\nnumber headings: first-level 2\n---\n# A\n\n## B\n");
      expect(run("number-headings")).toBe(true);
      // The level-1 headings are left alone; the first numbered level is the second.
      expect(text()).toBe("---\nnumber headings: first-level 2\n---\n# A\n\n## 1 B\n");
    });
  });

  describe("Number Headings, dialog and front matter", () => {
    const NOTE = "---\ntitle: T # kept\n---\n# A\n\n## B\n";
    const SETTING = "first-level 1, max 6, 1.1";
    /** The note on disk; the editor has no handle for the app, so it is read and written there. */
    let disk = "";

    beforeEach(async () => {
      disk = NOTE;
      vaultRoot.set("/v");
      vaultFiles.set(["Note.md"]);
      vi.mocked(invoke).mockImplementation(async (command: string, args?: unknown) => {
        if (command === "read_vault_file" || command === "read_text_file") return disk;
        if (command === "replace_text_file") disk = (args as { content: string }).content;
        return undefined;
      });
      path.set("/v/Note.md");
      view = new EditorView({ state: EditorState.create({ doc: NOTE }) });
      await enablePlugin(manifest, mainJs);
      TestBed.flushEffects();
      await settle();
    });

    const settle = async () => {
      for (let i = 0; i < 60; i++) await Promise.resolve();
    };
    const run = (id: string) => registry.execute(`number-headings-obsidian:${id}`);
    const modals = () => TestBed.inject(PluginModals).open();
    const dialog = () => modals()[0]!.containerEl;
    const click = async (label: string) => {
      const button = Array.from(dialog().querySelectorAll("button")).find(
        (b) => b.textContent === label,
      );
      button!.click();
      await settle();
    };

    it("shows the done dialog with its title, text and three buttons", () => {
      expect(run("number-headings-with-options")).toBe(true);
      expect(modals()).toHaveLength(1);
      expect(dialog().firstElementChild?.textContent).toBe(
        "Number Headings - Successfully Completed",
      );
      expect(dialog().textContent).toContain("Successfully updated all heading numbers");
      expect(Array.from(dialog().querySelectorAll("button"), (b) => b.textContent)).toEqual([
        "No",
        "Yes, save settings in document",
        "Yes, save settings in document, and automatically number",
      ]);
    });

    it("writes nothing for No", async () => {
      run("number-headings-with-options");
      await click("No");
      expect(modals()).toEqual([]);
      expect(disk).toBe(NOTE);
    });

    it.each([
      ["Yes, save settings in document", SETTING],
      ["Yes, save settings in document, and automatically number", `auto, ${SETTING}`],
    ])("writes the setting into the front matter for %s", async (button, setting) => {
      run("number-headings-with-options");
      await click(button);
      expect(modals()).toEqual([]);
      expect(disk).toBe(NOTE.replace("# kept\n", `# kept\nnumber headings: ${setting}\n`));
      expect(host.unmapped("number-headings-obsidian")).toEqual([]);
    });

    it("writes it with Save settings to front matter", async () => {
      run("save-settings-to-front-matter");
      await settle();
      expect(disk).toBe(NOTE.replace("# kept\n", `# kept\nnumber headings: ${SETTING}\n`));
    });

    it("closes the dialog when the plugin is disabled", async () => {
      run("number-headings-with-options");
      await host.disable("number-headings-obsidian");
      expect(modals()).toEqual([]);
    });
  });

  it("opens and closes a Modal, which calls onOpen and onClose once", async () => {
    await enablePlugin(
      DEMO,
      plugin(`const calls = (globalThis.demoCalls = []);
        class M extends o.Modal { onOpen() { calls.push("open"); } onClose() { calls.push("close"); } }
        const modal = (globalThis.demoModal = new M(this.app));
        calls.push(modal.app === this.app);
        modal.open(); modal.open();`),
    );
    const demo = globalThis as unknown as {
      demoCalls: unknown[];
      demoModal: { contentEl: HTMLElement; titleEl: HTMLElement; containerEl: HTMLElement };
    };
    const modals = TestBed.inject(PluginModals);
    const { containerEl, titleEl, contentEl } = demo.demoModal;
    expect(Array.from(containerEl.children)).toEqual([titleEl, contentEl]);
    expect(modals.open()).toHaveLength(1);
    modals.open()[0]!.close();
    modals.show(containerEl, () => {})();
    expect(modals.open()).toEqual([]);
    expect(demo.demoCalls).toEqual([true, "open", "close"]);
  });

  it("runs a command with a plain callback", async () => {
    await enablePlugin(
      DEMO,
      plugin(`globalThis.demoRuns = 0;
        this.addCommand({ id: "run", name: "Run", callback: () => { globalThis.demoRuns++; } });`),
    );
    expect(registry.execute("demo:run")).toBe(true);
    expect((globalThis as { demoRuns?: number }).demoRuns).toBe(1);
  });

  it("takes the default export of an ES module build", async () => {
    await enablePlugin(
      DEMO,
      `const o = require("obsidian"); exports.default = class extends o.Plugin {
        onload() { this.addCommand({ id: "run", name: "Run", callback() {} }); } };`,
    );
    expect(registry.get("demo:run")?.title).toBe("Demo: Run");
  });

  it("hides a command whose check fails", async () => {
    await enablePlugin(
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
      await enablePlugin(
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
      await enablePlugin(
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
      await enablePlugin(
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
      await enablePlugin(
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
      await enablePlugin(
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
      await enablePlugin(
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

  it("removes the commands of a plugin whose onload fails, which can be enabled again", async () => {
    const add = `this.addCommand({ id: "run", name: "Run", callback() {} });`;
    await expect(enablePlugin(DEMO, plugin(`${add} throw new Error("boom");`))).rejects.toThrow(
      "boom",
    );
    expect(registry.all()).toEqual([]);
    await enablePlugin(DEMO, plugin(add));
    expect(registry.all()).toHaveLength(1);
  });

  describe("lifecycle", () => {
    /** What the plugin under test reports, with `log(...)`. */
    let calls: string[];
    let failures: PluginFailures;
    let target: EventTarget;
    const globals = globalThis as { log?: (entry: string) => void; hooks?: unknown };

    const COMMAND = `this.addCommand({ id: "run", name: "Run", callback() {} });`;
    /** Registers with every registration method; each handler logs its name. */
    const EVERYTHING = `${COMMAND}
      this.register(() => log("undo"));
      this.registerInterval(setInterval(() => log("interval"), 1000));
      this.registerDomEvent(hooks.target, "ping", () => log("dom"));
      this.registerEvent(hooks.events.on(() => log("event")));
      this.registerEvent(this.app.workspace.on("file-open", () => {}));`;
    const lifecycle = (onload: string, onunload: string) =>
      `const o = require("obsidian"); module.exports = class extends o.Plugin {
        async onload() { ${onload} }
        onunload() { ${onunload} } };`;

    /** An event source with the event refs of Obsidian. */
    const events = {
      handlers: new Set<{ e: unknown; fn: () => void }>(),
      on(fn: () => void) {
        const ref = { e: events, fn };
        events.handlers.add(ref);
        return ref;
      },
      offref(ref: { e: unknown; fn: () => void }) {
        events.handlers.delete(ref);
      },
    };
    /** What still reacts, after everything a plugin can listen to happened once. */
    const reactions = () => {
      calls = [];
      vi.advanceTimersByTime(1000);
      target.dispatchEvent(new Event("ping"));
      for (const { fn } of events.handlers) fn();
      return calls;
    };
    const expectNothingLeft = () => {
      expect(reactions()).toEqual([]);
      expect(registry.all()).toEqual([]);
      expect(vi.getTimerCount()).toBe(0);
    };

    beforeEach(() => {
      calls = [];
      globals.log = (entry) => void calls.push(entry);
      target = new EventTarget();
      globals.hooks = { target, events };
      events.handlers.clear();
      failures = TestBed.inject(PluginFailures);
    });

    afterEach(() => {
      delete globals.log;
      delete globals.hooks;
    });

    it("removes the commands and event handlers on disable", async () => {
      await enablePlugin(DEMO, lifecycle(EVERYTHING, `log("onunload");`));
      expect(reactions()).toEqual(["interval", "dom", "event"]);
      expect(registry.all()).toHaveLength(1);
      calls = [];
      await host.disable("demo");
      expect(calls).toEqual(["undo", "onunload"]);
      expectNothingLeft();
      expect(failures.of("demo")).toBeNull();
      expect(host.unmapped("demo")).toEqual([]);
    });

    it("leaves the other plugins alone", async () => {
      await enablePlugin(DEMO, plugin(COMMAND));
      await enablePlugin({ ...DEMO, id: "other" }, plugin(COMMAND));
      await host.disable("demo");
      expect(registry.all().map((c) => c.id)).toEqual(["other:run"]);
    });

    it("runs onunload once, also when disabled twice", async () => {
      await enablePlugin(DEMO, lifecycle("", `log("onunload");`));
      await host.disable("demo");
      await host.disable("demo");
      await host.disable("unknown");
      expect(calls).toEqual(["onunload"]);
    });

    it("clears the interval of Number Headings on disable", async () => {
      await enablePlugin(manifest, mainJs);
      // Angular runs its effects in a timer.
      vi.advanceTimersByTime(100);
      expect(vi.getTimerCount()).toBe(1);
      await host.disable("number-headings-obsidian");
      expectNothingLeft();
    });

    it("reloads: onunload, then onload of a new instance, with nothing registered twice", async () => {
      const code = lifecycle(
        `log("onload " + this.seen); this.seen = true; ${EVERYTHING}`,
        `log("onunload");`,
      );
      await enablePlugin(DEMO, code);
      await reloadPlugin(DEMO, code);
      expect(calls).toEqual(["onload undefined", "undo", "onunload", "onload undefined"]);
      expect(reactions()).toEqual(["interval", "dom", "event"]);
      expect(registry.all().map((c) => c.id)).toEqual(["demo:run"]);
    });

    it("reloads with the new files: a command that is gone does not stay", async () => {
      await enablePlugin(DEMO, plugin(COMMAND));
      await reloadPlugin(DEMO, plugin(COMMAND.replace('"run"', '"new"')));
      expect(registry.all().map((c) => c.id)).toEqual(["demo:new"]);
    });

    it("is disabled and failed when the reloaded code fails", async () => {
      await enablePlugin(DEMO, plugin(EVERYTHING));
      const bad = plugin(`${EVERYTHING} throw new Error("boom");`);
      await expect(reloadPlugin(DEMO, bad)).rejects.toThrow("boom");
      expectNothingLeft();
      expect(failures.of("demo")).toBe("boom");
    });

    it("awaits an async onunload before onload runs again", async () => {
      const code = lifecycle(
        `log("onload");`,
        `return Promise.resolve().then(() => log("onunload"));`,
      );
      await enablePlugin(DEMO, code);
      await reloadPlugin(DEMO, code);
      expect(calls).toEqual(["onload", "onunload", "onload"]);
    });

    it.each([
      ["sync", ""],
      ["after an await", "await null;"],
    ])(
      "marks a plugin failed whose onload throws %s and removes what it registered",
      async (_, wait) => {
        await expect(
          enablePlugin(DEMO, plugin(`${EVERYTHING} ${wait} throw new Error("boom");`)),
        ).rejects.toThrow("boom");
        expectNothingLeft();
        expect(failures.of("demo")).toBe("boom");

        await enablePlugin(DEMO, plugin(COMMAND));
        expect(failures.of("demo")).toBeNull();
        expect(registry.all()).toHaveLength(1);
      },
    );

    it("marks a plugin failed whose main.js cannot run; disable forgets it", async () => {
      await expect(enablePlugin(DEMO, "not js")).rejects.toThrow("Unexpected");
      expect(failures.of("demo")).not.toBeNull();
      await host.disable("demo");
      expect(failures.of("demo")).toBeNull();
    });

    it.each([
      ["throws", `throw new Error("boom");`],
      ["rejects", `return Promise.reject(new Error("boom"));`],
    ])("disables a plugin whose onunload %s and marks it failed", async (_, onunload) => {
      await enablePlugin(DEMO, lifecycle(EVERYTHING, onunload));
      await host.disable("demo");
      expectNothingLeft();
      expect(failures.of("demo")).toBe("boom");

      await enablePlugin(DEMO, plugin(COMMAND));
      expect(failures.of("demo")).toBeNull();
    });

    it("undoes the rest when one undo function throws", async () => {
      await enablePlugin(
        DEMO,
        lifecycle(
          `${EVERYTHING} this.register(() => { throw new Error("undo"); });`,
          `log("onunload");`,
        ),
      );
      await host.disable("demo");
      expect(calls).toEqual(["undo", "onunload"]);
      expectNothingLeft();
      expect(failures.of("demo")).toBe("undo");
    });

    it("keeps nothing of a plugin whose onunload never ends", async () => {
      await enablePlugin(DEMO, lifecycle(EVERYTHING, `return new Promise(() => {});`));
      void host.disable("demo");
      expectNothingLeft();
      expect(failures.of("demo")).toBeNull();
    });

    it("marks a plugin failed that throws a value without text", async () => {
      await expect(
        enablePlugin(DEMO, plugin(`${EVERYTHING} throw Object.create(null);`)),
      ).rejects.toBeDefined();
      expectNothingLeft();
      expect(failures.of("demo")).toBe("unknown error");
    });

    describe("disabled while onload is pending", () => {
      it.each([
        ["registers more", EVERYTHING, "disabled while it loaded"],
        ["throws", `throw new Error("late");`, "late"],
      ])("keeps nothing when onload then %s", async (_, late, error) => {
        const enabling = enablePlugin(
          DEMO,
          lifecycle(
            `${EVERYTHING} await new Promise((r) => { hooks.go = r; }); ${late}`,
            `log("onunload");`,
          ),
        );
        const outcome = enabling.catch(String);
        await vi.waitFor(() => expect(globals.hooks).toHaveProperty("go"));
        await host.disable("demo");
        expect(calls).toEqual(["undo", "onunload"]);
        expectNothingLeft();
        (globals.hooks as { go: () => void }).go();
        expect(await outcome).toContain(error);
        expectNothingLeft();
        expect(failures.of("demo")).toBeNull();
      });

      it("does not run a plugin that is disabled before its main.js ran", async () => {
        const enabling = enablePlugin(DEMO, lifecycle(EVERYTHING, `log("onunload");`));
        const outcome = enabling.catch(String);
        await host.disable("demo");
        expect(await outcome).toContain("disabled while it loaded");
        expect(calls).toEqual([]);
        expectNothingLeft();
      });

      it("does not touch the next run when the old onload throws", async () => {
        const enabling = enablePlugin(
          DEMO,
          plugin(`await new Promise((r) => { hooks.go = r; }); throw new Error("late");`),
        );
        const outcome = enabling.catch(String);
        await vi.waitFor(() => expect(globals.hooks).toHaveProperty("go"));
        await reloadPlugin(DEMO, plugin(COMMAND));
        (globals.hooks as { go: () => void }).go();
        expect(await outcome).toContain("late");
        expect(registry.all()).toHaveLength(1);
        expect(failures.of("demo")).toBeNull();
        await host.disable("demo");
        expectNothingLeft();
      });
    });
  });

  it("keeps the globals of Obsidian until the last plugin is disabled", async () => {
    const obsidian = globalThis as { app?: unknown; moment?: unknown };
    const other = { ...DEMO, id: "other" };
    await enablePlugin(DEMO, plugin(""));
    const first = obsidian.app;
    expect(first).toBeDefined();
    await enablePlugin(other, plugin(""));
    const second = obsidian.app;
    expect(second).not.toBe(first);

    await host.disable("other");
    expect(obsidian.app).toBe(first);
    expect(obsidian.moment).toBeTypeOf("function");

    await enablePlugin(other, plugin(""));
    const third = obsidian.app;
    await host.disable("demo");
    expect(obsidian.app).toBe(third);
    await host.disable("other");
    expect(obsidian).not.toHaveProperty("app");
    expect(obsidian).not.toHaveProperty("moment");
  });

  it("drops the app of a plugin that fails to load from the globals", async () => {
    const obsidian = globalThis as { app?: unknown };
    await enablePlugin(DEMO, plugin(""));
    const { app } = obsidian;
    await expect(
      enablePlugin({ ...DEMO, id: "other" }, plugin(`throw new Error("no");`)),
    ).rejects.toThrow("no");
    expect(obsidian.app).toBe(app);
    await host.disable("demo");
  });

  it("refuses a plugin that is already enabled", async () => {
    await enablePlugin(DEMO, plugin(""));
    await expect(enablePlugin(DEMO, plugin(""))).rejects.toThrow("already enabled");
  });
});

describe("PluginHost markdown processors", () => {
  it("registers a code block processor and removes it when the plugin is disabled", async () => {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        providePluginCodeStand(),
        { provide: DocumentService, useValue: { path: signal(null) } },
        { provide: EditorService, useValue: { handle: null } },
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
        ].map((provide) => ({ provide, useValue: {} })),
        { provide: WorkspaceService, useValue: { vaultRoot: () => null } },
      ],
    });
    const host = TestBed.inject(PluginHost);
    const markdown = TestBed.inject(PluginMarkdown);
    await enablePlugin(
      DEMO,
      plugin(
        `this.registerMarkdownCodeBlockProcessor("chart", (src, el) => { el.textContent = "drawn"; });
        this.registerMarkdownCodeBlockProcessor("broken", () => { throw new Error("boom"); });`,
      ),
    );
    const root = document.createElement("div");
    root.innerHTML = '<pre><code class="language-chart">x</code></pre>';
    await markdown.process(root, { path: "N.md", vaultRoot: null, text: "" });
    expect(root.textContent).toBe("drawn");
    // An error names the plugin as the plugin list does, not by its id.
    const broken = document.createElement("div");
    broken.innerHTML = '<pre><code class="language-broken">x</code></pre>';
    await markdown.process(broken, { path: "N.md", vaultRoot: null, text: "" });
    expect(broken.querySelector(".plugin-error")?.textContent).toContain('The plugin "Demo" could');
    await host.disable("demo");
    expect(root.querySelector("code.language-chart")).not.toBeNull();
    await markdown.process(root, { path: "N.md", vaultRoot: null, text: "" });
    expect(root.textContent).toBe("x");
  });
});
