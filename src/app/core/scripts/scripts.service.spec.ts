// @vitest-environment jsdom
import "@angular/compiler";
import { signal } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const invoke = vi.hoisted(() => vi.fn());
const platform = vi.hoisted(() => ({ kind: "desktop" }));
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
vi.mock("@gravionlabs/helix-app", () => ({
  getHxPlatform: () => platform.kind,
  getHxPlatformKind: (p: string) => p,
}));

import { CommandRegistry } from "../commands/command-registry";
import type { ScriptInfo, ScriptRunResult } from "../file/backend";
import { SettingsService } from "../settings/settings.service";
import { TabsService } from "../tabs/tabs.service";
import { WorkspaceService } from "../workspace/workspace.service";
import { ScriptsService } from "./scripts.service";
import { scriptTemplate } from "./scripts-core";
import { mindMapTemplate } from "./templates/mind-map";
import { otherReason, script } from "./scripts.testing";

const NOTE = "# Note\n\nold words\n";

const ok = (over: Partial<ScriptRunResult> = {}): ScriptRunResult => ({
  status: "ok",
  reason: null,
  text: "the answer\n",
  changedFiles: [],
  outputError: null,
  target: "show",
  ...over,
});

interface Fake {
  scripts: ScriptInfo[];
  result: ScriptRunResult | Promise<ScriptRunResult>;
  /** The paths of the vault that exist. */
  existing: string[];
}

describe("ScriptsService", () => {
  const vaultRoot = signal<string | null>("/v");
  const scriptPins = signal<Record<string, string[]>>({});
  const showPanelTab = vi.fn();
  let fake: Fake;
  /** The calls in the order they happened, commands and editor actions. */
  let log: string[];
  let text: string;
  let selection: { start: number; end: number; text: string } | null;
  let dirty: boolean;
  let editing: boolean;

  const handle = {
    flush: vi.fn(async () => void log.push("flush")),
    dirty: () => dirty,
    blocked: () => false,
    selection: () => selection,
    holdsNote: () => true,
    editText: vi.fn(async (change: (t: string) => string) => {
      text = change(text);
    }),
  };
  const openPinned = vi.fn(async (path: string) => void log.push(`open ${path}`));
  const toggle = vi.fn(async () => void log.push("edit"));
  const tab = {
    view: () => null,
    doc: { path: () => "/v/notes/a.md", content: () => text },
    editor: { editing: () => editing, handle, toggle },
  };

  const calls = (command: string) => invoke.mock.calls.filter((c) => c[0] === command);

  beforeAll(() => TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting()));

  beforeEach(() => {
    platform.kind = "desktop";
    vaultRoot.set("/v");
    scriptPins.set({});
    showPanelTab.mockClear();
    handle.editText.mockClear();
    openPinned.mockClear();
    fake = { scripts: [script()], result: ok(), existing: [] };
    log = [];
    text = NOTE;
    selection = null;
    dirty = false;
    editing = true;
    invoke.mockReset().mockImplementation(async (command: string, args) => {
      log.push(command);
      if (command === "scripts_list") return structuredClone(fake.scripts);
      if (command === "script_trust") {
        const a = args as { file: string; grants: string[] };
        fake.scripts = fake.scripts.map((s) =>
          s.file === a.file
            ? { ...s, trust: "trusted" as const, grants: a.grants, runnable: true, reason: null }
            : s,
        );
        return undefined;
      }
      if (command === "script_run") return fake.result;
      if (command === "script_stop") return true;
      if (command === "path_exists") return fake.existing.includes((args as { path: string }).path);
      return undefined;
    });
  });

  async function create(): Promise<ScriptsService> {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        { provide: SettingsService, useValue: { scriptPins, showPanelTab } },
        { provide: WorkspaceService, useValue: { vaultRoot } },
        {
          provide: TabsService,
          useValue: {
            activeTab: () => tab,
            tabsOf: () => [tab],
            panes: () => [{ tabs: [tab] }],
            openPinned,
          },
        },
      ],
    });
    const service = TestBed.inject(ScriptsService);
    await flush();
    return service;
  }

  /** Runs the effects and the promises they started. */
  async function flush(): Promise<void> {
    TestBed.tick();
    await new Promise((resolve) => setTimeout(resolve));
    TestBed.tick();
  }

  const file = ".agents/scripts/summarize.md";

  describe("the palette", () => {
    it("lists `Script: <name>` for each script of the vault", async () => {
      fake.scripts = [
        script(),
        script({ name: "translate", file: ".agents/scripts/translate.md", description: null }),
      ];
      await create();
      const commands = TestBed.inject(CommandRegistry)
        .available()
        .filter((c) => c.title.startsWith("Script: "));
      expect(commands.map((c) => [c.title, c.detail])).toEqual([
        ["Script: summarize", "Summarize the note"],
        ["Script: translate", undefined],
      ]);
    });

    it("shows the reason of a script that cannot run, which does not start", async () => {
      const reason = "claude was not found: install it and sign in";
      const why = otherReason(reason);
      fake.scripts = [script({ runnable: false, reason: why, blocked: why, trust: "trusted" })];
      const service = await create();
      const command = TestBed.inject(CommandRegistry).get(`script:${file}`)!;
      expect(command.detail).toBe(reason);

      // The palette runs a command through the registry.
      expect(TestBed.inject(CommandRegistry).execute(command.id)).toBe(true);
      await flush();

      expect(calls("script_run")).toHaveLength(0);
      expect(service.trustRequest()).toBeNull();
      expect(service.outcome()).toMatchObject({ status: "refused", reason, review: false });
      expect(showPanelTab).toHaveBeenCalledWith("result");
    });

    it("follows a change under .agents/scripts/ and nothing else", async () => {
      const service = await create();
      fake.scripts = [];
      await service.onVaultChanged([{ path: "notes/a.md", kind: "create" }]);
      expect(service.scripts()).toHaveLength(1);
      await service.onVaultChanged([{ path: ".agents/scripts/summarize.md", kind: "remove" }]);
      await flush();
      expect(service.scripts()).toEqual([]);
      expect(TestBed.inject(CommandRegistry).get(`script:${file}`)).toBeUndefined();
    });

    it("lists the scripts of the vault that opens", async () => {
      vaultRoot.set(null);
      const service = await create();
      expect(calls("scripts_list")).toHaveLength(0);
      vaultRoot.set("/w");
      await flush();
      expect(service.scripts()).toHaveLength(1);
    });
  });

  describe("a new script", () => {
    const path = "/v/.agents/scripts/translate.md";

    it("is a command of the palette that asks for the name", async () => {
      const service = await create();
      const commands = TestBed.inject(CommandRegistry);
      expect(commands.get("new-agent-script")?.title).toBe("New agent script");
      commands.execute("new-agent-script");
      expect(service.nameRequest()).toBe(true);
    });

    it("is created from the template through the file commands and opened", async () => {
      editing = false;
      const service = await create();
      log = [];

      await expect(service.create("translate")).resolves.toBeNull();

      expect(calls("create_dir")[0]![1]).toEqual({ path: "/v/.agents/scripts" });
      expect(calls("create_file")[0]![1]).toEqual({ path });
      expect(calls("replace_text_file")[0]![1]).toEqual({
        path,
        expected: "",
        content: scriptTemplate("translate"),
      });
      expect(log.filter((c) => !["scripts_list", "flush"].includes(c))).toEqual([
        "path_exists",
        "create_dir",
        "create_file",
        "replace_text_file",
        `open ${path}`,
        "edit",
      ]);
    });

    it("is created from the mind map template when that is chosen", async () => {
      editing = false;
      const service = await create();
      await expect(service.create("mind-map", "mind-map")).resolves.toBeNull();
      expect(calls("replace_text_file")[0]![1]).toMatchObject({
        content: mindMapTemplate("mind-map"),
      });
    });

    it.each(["empty", "mind-map"] as const)(
      "refuses a name that exists, with the template %s",
      async (template) => {
        const service = await create();
        await expect(service.create("summarize", template)).resolves.toContain("already exists");
        for (const command of ["create_file", "replace_text_file"])
          expect(calls(command), command).toHaveLength(0);
      },
    );

    it.each(["", "Translate", "a b", "../x", "-a"])(
      "creates nothing for the name %j",
      async (name) => {
        const service = await create();
        await expect(service.create(name)).resolves.toContain("lowercase letters");
        for (const command of ["create_dir", "create_file", "replace_text_file"])
          expect(calls(command), command).toHaveLength(0);
        expect(openPinned).not.toHaveBeenCalled();
      },
    );

    it.each([
      ["a script of that name", "summarize", []],
      ["a file of that name", "translate", [path]],
    ])("creates nothing when there is %s", async (_why, name, existing) => {
      fake.existing = existing;
      const service = await create();
      await expect(service.create(name)).resolves.toBe(`A script named ${name} already exists.`);
      for (const command of ["create_dir", "create_file", "replace_text_file"])
        expect(calls(command), command).toHaveLength(0);
      expect(openPinned).not.toHaveBeenCalled();
    });

    it("says why the file commands refused, and writes nothing over a file", async () => {
      const service = await create();
      const answer = invoke.getMockImplementation()!;
      invoke.mockImplementation(async (command: string, args) => {
        if (command === "create_file") throw "already exists";
        return answer(command, args);
      });
      await expect(service.create("translate")).resolves.toContain("already exists");
      expect(calls("replace_text_file")).toHaveLength(0);
      expect(openPinned).not.toHaveBeenCalled();
    });
  });

  describe("trust", () => {
    const grantTools = ["Bash(git status)"];

    it("asks for an untrusted script, trusts the shown hash and then runs", async () => {
      fake.scripts = [
        script({
          trust: "untrusted",
          sha256: "abc",
          grantTools,
          runnable: false,
          reason: otherReason("the tools Bash need a grant in the trust dialog"),
        }),
      ];
      const service = await create();
      const done = service.start(file);
      await flush();
      expect(service.trustRequest()?.script.sha256).toBe("abc");
      expect(calls("script_run")).toHaveLength(0);

      // The file changes while the dialog is open: what was shown is what gets trusted.
      fake.scripts = [{ ...fake.scripts[0]!, sha256: "def" }];
      service.trustRequest()!.answer({ grants: grantTools, trigger: false });
      await done;

      expect(calls("script_trust")[0]![1]).toEqual({
        file,
        sha256: "abc",
        grants: grantTools,
        trigger: false,
      });
      expect(log.indexOf("script_trust")).toBeLessThan(log.indexOf("script_run"));
      expect(service.trustRequest()).toBeNull();
    });

    it("trusts a script with a folder trigger with the trigger flag of the dialog", async () => {
      fake.scripts = [script({ trust: "untrusted", watch: ["Inbox"] })];
      const service = await create();
      const done = service.start(file);
      await flush();
      service.trustRequest()!.answer({ grants: [], trigger: true });
      await done;
      expect(calls("script_trust")[0]![1]).toMatchObject({ file, trigger: true });
    });

    it("asks again for a trusted folder trigger whose statement was never shown", async () => {
      fake.scripts = [script({ trust: "trusted", watch: ["Inbox"], triggerTrusted: false })];
      const service = await create();
      const done = service.start(file);
      await flush();
      expect(service.trustRequest()).not.toBeNull();
      service.trustRequest()!.answer(null);
      await done;
      expect(calls("script_trust")).toHaveLength(0);
      expect(calls("script_run")).toHaveLength(0);
    });

    it("does not ask for a folder trigger that is trusted with its statement", async () => {
      fake.scripts = [script({ trust: "trusted", watch: ["Inbox"], triggerTrusted: true })];
      const service = await create();
      await service.start(file);
      expect(service.trustRequest()).toBeNull();
      expect(calls("script_run")).toHaveLength(1);
    });

    it("does nothing when the dialog is cancelled", async () => {
      fake.scripts = [script({ trust: "changed" })];
      const service = await create();
      const done = service.start(file);
      await flush();
      service.trustRequest()!.answer(null);
      await done;
      expect(calls("script_trust")).toHaveLength(0);
      expect(calls("script_run")).toHaveLength(0);
    });

    it("shows why the trust was refused and does not run", async () => {
      fake.scripts = [script({ trust: "untrusted" })];
      const service = await create();
      invoke.mockImplementation(async (command: string) => {
        if (command === "scripts_list") return fake.scripts;
        if (command === "script_trust") throw "summarize.md changed since it was shown";
        return undefined;
      });
      const done = service.start(file);
      await flush();
      service.trustRequest()!.answer({ grants: [], trigger: false });
      await done;
      expect(calls("script_run")).toHaveLength(0);
      expect(service.outcome()?.reason).toContain("changed since it was shown");
    });

    it("offers the dialog again for a trusted script that misses a grant", async () => {
      const reason = "the tools Bash need a grant in the trust dialog";
      fake.scripts = [script({ grantTools, runnable: false, reason: otherReason(reason) })];
      const service = await create();
      await service.start(file);
      expect(calls("script_run")).toHaveLength(0);
      expect(service.outcome()).toMatchObject({ reason, review: true });

      const done = service.start(file, { review: true });
      await flush();
      service.trustRequest()!.answer({ grants: grantTools, trigger: false });
      await done;
      expect(calls("script_run")).toHaveLength(1);
    });

    it("drops the question when another vault opens", async () => {
      fake.scripts = [script({ trust: "untrusted" })];
      const service = await create();
      const done = service.start(file);
      await flush();
      vaultRoot.set("/w");
      await flush();
      await done;
      expect(service.trustRequest()).toBeNull();
      expect(calls("script_trust")).toHaveLength(0);
    });
  });

  describe("the start", () => {
    it("saves the unsaved edits before the run and passes the note", async () => {
      const service = await create();
      await service.start(file);
      expect(log.indexOf("flush")).toBeGreaterThan(-1);
      expect(log.indexOf("flush")).toBeLessThan(log.indexOf("script_run"));
      expect(calls("script_run")[0]![1]).toEqual({
        file,
        fileArg: "notes/a.md",
        selection: null,
        inputs: {},
      });
    });

    it("does not start while the note cannot be saved", async () => {
      dirty = true;
      const service = await create();
      await service.start(file);
      expect(calls("script_run")).toHaveLength(0);
      expect(service.notice()).toContain("not saved");
    });

    it("passes the selection when there is one", async () => {
      selection = { start: 8, end: 17, text: "old words" };
      const service = await create();
      await service.start(file);
      expect(calls("script_run")[0]![1]).toMatchObject({ selection: "old words" });
    });

    it("does not start a script that uses {selection} without one, and says why", async () => {
      fake.scripts = [script({ usesSelection: true })];
      const service = await create();
      await service.start(file);
      expect(calls("script_run")).toHaveLength(0);
      expect(service.outcome()?.reason).toContain("{selection}");
    });

    it("asks for the declared inputs and passes the answers", async () => {
      fake.scripts = [
        script({
          inputs: [{ name: "language", description: null, default: "en", required: false }],
        }),
      ];
      const service = await create();
      const done = service.start(file);
      await flush();
      service.inputsRequest()!.answer({ language: "de" });
      await done;
      expect(calls("script_run")[0]![1]).toMatchObject({ inputs: { language: "de" } });
    });
  });

  describe("a run", () => {
    it("shows as running until it ends, and Stop calls script_stop", async () => {
      let end!: (result: ScriptRunResult) => void;
      fake.result = new Promise((resolve) => (end = resolve));
      const service = await create();
      const done = service.start(file);
      await flush();
      expect(service.running().map((r) => r.name)).toEqual(["summarize"]);

      await service.stop(file);
      expect(calls("script_stop")[0]![1]).toEqual({ file });

      end(ok({ status: "cancelled", text: "" }));
      await done;
      expect(service.running()).toEqual([]);
      expect(service.outcome()?.status).toBe("cancelled");
    });

    it("shows the runner's reason for a second start and keeps the first running", async () => {
      let end!: (result: ScriptRunResult) => void;
      fake.result = new Promise((resolve) => (end = resolve));
      const service = await create();
      const first = service.start(file);
      await flush();
      const reason = "a run of this script is already running";
      fake.result = ok({ status: "refused", reason: otherReason(reason), text: "", target: null });
      await service.start(file);
      expect(service.outcome()?.reason).toBe(reason);
      expect(service.running()).toHaveLength(1);
      end(ok());
      await first;
    });
  });

  describe("the output", () => {
    it("shows the text of `show` in the result panel", async () => {
      const service = await create();
      await service.start(file);
      expect(service.outcome()).toMatchObject({ status: "ok", text: "the answer\n" });
      expect(showPanelTab).toHaveBeenCalledWith("result");
    });

    it.each(["file", "append"] as const)("leaves `%s` to the runner", async (target) => {
      fake.result = ok({ target });
      const service = await create();
      await service.start(file);
      expect(service.outcome()).toBeNull();
      expect(handle.editText).not.toHaveBeenCalled();
      expect(service.notice()).toContain("summarize");
    });

    it("keeps the text in the panel when the runner could not write it", async () => {
      fake.result = ok({ status: "error", target: "file", outputError: "x.md exists" });
      const service = await create();
      await service.start(file);
      expect(service.outcome()).toMatchObject({ reason: "x.md exists", text: "the answer\n" });
    });

    it("replaces the unchanged selection", async () => {
      selection = { start: 8, end: 17, text: "old words" };
      fake.result = ok({ target: "replace", text: "new words\n" });
      const service = await create();
      await service.start(file);
      expect(text).toBe("# Note\n\nnew words\n");
      expect(service.outcome()).toBeNull();
    });

    it("shows the answer when the selection changed during the run", async () => {
      selection = { start: 8, end: 17, text: "old words" };
      fake.result = ok({ target: "replace", text: "new words" });
      const service = await create();
      invoke.mockImplementation(async (command: string) => {
        if (command === "scripts_list") return fake.scripts;
        text = "# Note\n\nother words\n";
        return fake.result;
      });
      await service.start(file);
      expect(text).toBe("# Note\n\nother words\n");
      expect(service.outcome()).toMatchObject({ status: "ok", text: "new words" });
      expect(service.outcome()?.note).toContain("changed during the run");
    });

    it("shows the answer when the editor is gone", async () => {
      selection = { start: 8, end: 17, text: "old words" };
      const service = await create();
      invoke.mockImplementation(async (command: string) => {
        if (command === "scripts_list") return fake.scripts;
        editing = false;
        return ok({ target: "replace" });
      });
      await service.start(file);
      expect(handle.editText).not.toHaveBeenCalled();
      expect(service.outcome()?.note).toContain("not open any more");
    });

    it.each(["error", "failed", "timeout", "cancelled", "refused"] as const)(
      "applies nothing after `%s` and shows the reason",
      async (status) => {
        selection = { start: 8, end: 17, text: "old words" };
        fake.result = ok({ status, reason: otherReason(`it was ${status}`), target: "replace" });
        const service = await create();
        await service.start(file);
        expect(handle.editText).not.toHaveBeenCalled();
        expect(text).toBe(NOTE);
        expect(service.outcome()).toMatchObject({ status, reason: `it was ${status}` });
      },
    );
  });

  it("pins a script to the toolbar per vault", async () => {
    const service = await create();
    const commands = TestBed.inject(CommandRegistry);
    commands.execute(`script-pin:${file}`);
    await flush();
    expect(scriptPins()).toEqual({ "/v": [file] });
    expect(service.pinned().map((s) => s.name)).toEqual(["summarize"]);
    expect(commands.get(`script-pin:${file}`)?.title).toContain("Unpin");

    vaultRoot.set("/w");
    await flush();
    expect(service.pinned()).toEqual([]);

    vaultRoot.set("/v");
    await flush();
    service.togglePin(file);
    expect(scriptPins()).toEqual({});
  });

  it("registers no command and no button and calls nothing on iOS", async () => {
    platform.kind = "mobile";
    scriptPins.set({ "/v": [file] });
    const service = await create();
    await service.start(file);
    await service.stop(file);
    await service.onVaultChanged([{ path: file, kind: "create" }]);
    service.togglePin(file);
    expect(TestBed.inject(CommandRegistry).all()).toEqual([]);
    expect(service.pinned()).toEqual([]);
    service.askName();
    await service.edit(file);
    await expect(service.create("translate")).resolves.toBe("No vault is open.");
    expect(service.nameRequest()).toBe(false);
    expect(openPinned).not.toHaveBeenCalled();
    expect(invoke).not.toHaveBeenCalled();
  });
});
