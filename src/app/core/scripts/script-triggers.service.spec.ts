// @vitest-environment jsdom
import "@angular/compiler";
import { signal } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { HxMessageService } from "@gravionlabs/helix-ui";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const invoke = vi.hoisted(() => vi.fn());
const events = vi.hoisted(() => ({ handler: null as null | ((e: { payload: unknown }) => void) }));
const platform = vi.hoisted(() => ({ kind: "desktop" }));
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(async (_name: string, handler: (e: { payload: unknown }) => void) => {
    events.handler = handler;
    return () => undefined;
  }),
}));
vi.mock("@gravionlabs/helix-app", () => ({
  getHxPlatform: () => platform.kind,
  getHxPlatformKind: (p: string) => p,
}));

import { CommandRegistry } from "../commands/command-registry";
import type { OfferedFile, ScriptTriggerEvent } from "../file/backend";
import { ReviewService } from "../git/review.service";
import { SettingsService } from "../settings/settings.service";
import { ShellService } from "../shell/shell.service";
import { TabsService } from "../tabs/tabs.service";
import { WorkspaceService } from "../workspace/workspace.service";
import { ScriptTriggersService } from "./script-triggers.service";
import { ScriptsService } from "./scripts.service";
import { otherReason, script } from "./scripts.testing";

const TRIAGE = ".agents/scripts/triage.md";
const offer = (
  file: string,
  reason = otherReason("it arrived while Nixe was closed"),
): OfferedFile => ({
  script: TRIAGE,
  file,
  reason,
});

describe("ScriptTriggersService", () => {
  const vaultRoot = signal<string | null>("/v");
  const watched = signal(0);
  const scriptTriggersEnabled = signal(true);
  const reviewBranchPrefix = signal("claude/");
  const save = vi.fn(async () => undefined);
  const refreshScripts = vi.fn(async () => undefined);
  const notice = signal<string | null>(null);
  const branches = signal<{ name: string }[]>([]);
  const refreshReview = vi.fn(async () => undefined);
  const view = vi.fn(async () => undefined);
  const openView = vi.fn();
  const show = vi.fn();
  const add = vi.fn();
  const remove = vi.fn();
  /** The offered list of the core. */
  let offered: OfferedFile[];

  const calls = (command: string) => invoke.mock.calls.filter((c) => c[0] === command);

  beforeAll(() => TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting()));

  beforeEach(() => {
    platform.kind = "desktop";
    events.handler = null;
    vaultRoot.set("/v");
    watched.set(0);
    scriptTriggersEnabled.set(true);
    notice.set(null);
    branches.set([]);
    offered = [];
    for (const mock of [save, refreshScripts, refreshReview, view, openView, show, remove])
      mock.mockClear();
    let id = 0;
    add.mockReset().mockImplementation(() => ++id);
    invoke.mockReset().mockImplementation(async (command: string, args) => {
      if (command === "script_trigger_offered") return structuredClone(offered);
      if (command === "script_trigger_run_offered") {
        const { file } = args as { file: string };
        offered = offered.filter((o) => o.file !== file);
      }
      return undefined;
    });
  });

  async function create(): Promise<ScriptTriggersService> {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        { provide: HxMessageService, useValue: { add, remove } },
        { provide: ReviewService, useValue: { refresh: refreshReview, branches, view } },
        {
          provide: ScriptsService,
          useValue: {
            scripts: signal([script({ name: "triage", file: TRIAGE })]),
            refresh: refreshScripts,
            notice,
          },
        },
        {
          provide: SettingsService,
          useValue: { scriptTriggersEnabled, reviewBranchPrefix, save },
        },
        { provide: ShellService, useValue: { show } },
        { provide: TabsService, useValue: { openView } },
        { provide: WorkspaceService, useValue: { vaultRoot, watched } },
      ],
    });
    const service = TestBed.inject(ScriptTriggersService);
    await flush();
    return service;
  }

  async function flush(): Promise<void> {
    TestBed.tick();
    await new Promise((resolve) => setTimeout(resolve));
    TestBed.tick();
  }

  async function emit(over: Partial<ScriptTriggerEvent>): Promise<void> {
    events.handler!({
      payload: {
        script: TRIAGE,
        file: "Inbox/a.md",
        state: "running",
        reason: null,
        branch: null,
        ...over,
      },
    });
    await flush();
  }

  describe("offered files", () => {
    it("shows a notice for the files offered when the vault opens", async () => {
      const service = await create();
      expect(add).not.toHaveBeenCalled();
      offered = [offer("Inbox/a.md"), offer("Inbox/b.md")];
      watched.set(1);
      await flush();
      expect(service.offered()).toEqual(offered);
      expect(add).toHaveBeenCalledTimes(1);
      expect(add.mock.calls[0]![0]).toMatchObject({
        severity: "info",
        summary: "2 files wait for a folder trigger",
        action: { label: "Show files" },
      });
    });

    it("shows a notice for an `offered` event, one at a time, that opens the list", async () => {
      const service = await create();
      offered = [offer("Inbox/a.md")];
      await emit({ state: "offered" });
      expect(add.mock.calls[0]![0].summary).toBe("1 file waits for a folder trigger");
      offered = [...offered, offer("Inbox/b.md")];
      await emit({ state: "offered", file: "Inbox/b.md" });
      expect(remove).toHaveBeenCalledWith(1);
      expect(add).toHaveBeenCalledTimes(2);
      expect(service.dialogOpen()).toBe(false);

      add.mock.calls[1]![0].action.run();
      expect(service.dialogOpen()).toBe(true);
      expect(remove).toHaveBeenCalledWith(2);
    });

    it("runs a chosen file and leaves the others on the list", async () => {
      offered = [offer("Inbox/a.md"), offer("Inbox/b.md")];
      const service = await create();
      watched.set(1);
      await flush();
      service.openOffered();
      await service.run([offered[0]!]);
      expect(calls("script_trigger_run_offered").map((c) => c[1])).toEqual([
        { script: TRIAGE, file: "Inbox/a.md" },
      ]);
      expect(service.offered().map((o) => o.file)).toEqual(["Inbox/b.md"]);
      expect(service.dialogOpen()).toBe(true);
    });

    it("says why a chosen file did not start", async () => {
      offered = [offer("Inbox/a.md")];
      const service = await create();
      service.openOffered();
      await flush();
      const answer = invoke.getMockImplementation()!;
      invoke.mockImplementation(async (command: string, args) => {
        if (command === "script_trigger_run_offered") throw "triage does not trigger now";
        return answer(command, args);
      });
      await service.run(service.offered());
      expect(service.error()).toBe("triage does not trigger now");
      expect(service.dialogOpen()).toBe(true);
      expect(service.starting()).toBe(false);
    });

    it("takes dismissed files off the list without running them", async () => {
      offered = [offer("Inbox/a.md")];
      const service = await create();
      service.openOffered();
      await flush();
      service.dismiss(service.offered());
      expect(service.offered()).toEqual([]);
      expect(service.dialogOpen()).toBe(false);
      watched.set(1);
      await flush();
      expect(service.offered()).toEqual([]);
      expect(add).not.toHaveBeenCalled();
      expect(calls("script_trigger_run_offered")).toHaveLength(0);
      // The core offers it again, for example after a failed run.
      await emit({ state: "offered" });
      expect(service.offered()).toHaveLength(1);
    });

    it("forgets the list and the notice of the vault that is left", async () => {
      offered = [offer("Inbox/a.md")];
      const service = await create();
      watched.set(1);
      await flush();
      vaultRoot.set("/w");
      await flush();
      expect(service.offered()).toEqual([]);
      expect(remove).toHaveBeenCalledWith(1);
    });

    it("is a command of the palette while files wait", async () => {
      const service = await create();
      const commands = TestBed.inject(CommandRegistry);
      const listed = () => commands.available().some((c) => c.id === "show-offered-files");
      expect(listed()).toBe(false);
      offered = [offer("Inbox/a.md")];
      await emit({ state: "offered" });
      expect(listed()).toBe(true);
      commands.execute("show-offered-files");
      expect(service.dialogOpen()).toBe(true);
    });
  });

  describe("runs", () => {
    it("has the running triggered run by script name until it ends", async () => {
      const service = await create();
      await emit({ state: "running" });
      expect(service.running()).toEqual([{ script: TRIAGE, name: "triage" }]);
      await emit({ state: "done", branch: "claude/script-triage-1" });
      expect(service.running()).toEqual([]);
      expect(service.failures()).toEqual([]);
      expect(service.lastResult(TRIAGE)).toMatchObject({ branch: "claude/script-triage-1" });
      expect(refreshReview).toHaveBeenCalled();
    });

    it("keeps a failure until the user opens it", async () => {
      const service = await create();
      await emit({ state: "running" });
      await emit({ state: "failed", reason: otherReason("boom") });
      expect(service.running()).toEqual([]);
      expect(service.failures()).toEqual([{ script: TRIAGE, name: "triage" }]);
      await emit({ state: "running" });
      await emit({ state: "done" });
      expect(service.failures()).toHaveLength(1);
      service.openFailure(TRIAGE);
      expect(service.failures()).toEqual([]);
      expect(show).toHaveBeenCalledWith("scripts");
    });

    it("gives a run that ends after a vault switch to the vault it started in", async () => {
      const service = await create();
      await emit({ state: "running" });
      vaultRoot.set("/w");
      await flush();
      expect(service.running()).toEqual([]);
      await emit({ state: "failed", reason: otherReason("boom") });
      expect(service.failures()).toEqual([]);
      expect(service.lastResult(TRIAGE)).toBeNull();
      vaultRoot.set("/v");
      await flush();
      expect(service.failures()).toHaveLength(1);
      expect(service.lastResult(TRIAGE)).toMatchObject({
        state: "failed",
        reason: otherReason("boom"),
      });
    });

    it("opens the review of a branch, or says that it is not waiting any more", async () => {
      const service = await create();
      branches.set([{ name: "claude/script-triage-1" }]);
      await service.openReview("claude/script-triage-1");
      expect(show).toHaveBeenCalledWith("git");
      expect(view).toHaveBeenCalledWith({ name: "claude/script-triage-1" });
      expect(openView).toHaveBeenCalledWith("review");

      openView.mockClear();
      await service.openReview("claude/script-triage-0");
      expect(openView).not.toHaveBeenCalled();
      expect(notice()).toContain("not waiting for review");
    });
  });

  it("reads the scripts again when the setting changes, after it is saved", async () => {
    await create();
    expect(refreshScripts).not.toHaveBeenCalled();
    scriptTriggersEnabled.set(false);
    await flush();
    expect(save).toHaveBeenCalled();
    expect(refreshScripts).toHaveBeenCalled();
  });

  it("does nothing on iOS", async () => {
    platform.kind = "mobile";
    watched.set(1);
    await create();
    expect(events.handler).toBeNull();
    expect(invoke).not.toHaveBeenCalled();
  });
});
