// @vitest-environment jsdom
import "@angular/compiler";
import { signal } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));

import type { ScriptInfo } from "../../core/file/backend";
import { SettingsService } from "../../core/settings/settings.service";
import { otherReason, reason, script } from "../../core/scripts/scripts.testing";
import { ScriptTriggersService } from "../../core/scripts/script-triggers.service";
import { ScriptsService } from "../../core/scripts/scripts.service";
import type { TriggerResult } from "../../core/scripts/triggers-core";
import { TabsService } from "../../core/tabs/tabs.service";
import { WorkspaceService } from "../../core/workspace/workspace.service";
import { ScriptNameDialogComponent } from "./script-name-dialog.component";
import { ScriptsListComponent } from "./scripts-list.component";

const COPILOT = 'the harness "copilot" does not run scripts in Nixe';
const INVALID = reason(
  "invalid",
  { errors: "tools: must be an array of tool names" },
  "invalid: tools: must be an array of tool names",
);
const SCRIPTS: ScriptInfo[] = [
  script(),
  script({
    file: ".agents/scripts/triage.md",
    name: "triage",
    description: null,
    output: "append",
    outputPath: "Triage.md",
    triggers: [{ watch: "Inbox" }, { schedule: "0 8 * * 1" }],
    trust: "changed",
  }),
  script({
    file: ".agents/scripts/other.md",
    name: "other",
    runnable: false,
    reason: otherReason(COPILOT),
    blocked: otherReason(COPILOT),
    trust: "untrusted",
  }),
  script({
    file: ".agents/scripts/broken.md",
    name: "broken",
    valid: false,
    validation: INVALID,
    output: null,
    runnable: false,
    reason: INVALID,
    blocked: INVALID,
  }),
];

const openPinned = vi.fn(async () => undefined);
const openReview = vi.fn();
const triggersEnabled = signal(true);
const results = signal<Record<string, TriggerResult>>({});
const tab = {
  view: () => null,
  doc: { path: () => null, content: () => "" },
  editor: { editing: () => true, handle: null },
};

beforeAll(() => {
  window.matchMedia = vi.fn().mockReturnValue({ matches: false, addEventListener: vi.fn() });
  TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting());
});

beforeEach(() => {
  openPinned.mockClear();
  openReview.mockClear();
  triggersEnabled.set(true);
  results.set({});
  invoke.mockReset().mockImplementation(async (command: string) => {
    if (command === "scripts_list") return structuredClone(SCRIPTS);
    if (command === "script_run")
      return { status: "ok", reason: null, text: "done", outputError: null, target: "show" };
    if (command === "path_exists") return false;
    return undefined;
  });
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({
    providers: [
      {
        provide: SettingsService,
        useValue: {
          scriptPins: signal({}),
          showPanelTab: vi.fn(),
          scriptTriggersEnabled: triggersEnabled,
        },
      },
      {
        provide: ScriptTriggersService,
        useValue: { lastResult: (file: string) => results()[file] ?? null, openReview },
      },
      { provide: WorkspaceService, useValue: { vaultRoot: signal("/v") } },
      {
        provide: TabsService,
        useValue: { activeTab: () => tab, tabsOf: () => [], panes: () => [], openPinned },
      },
    ],
  });
});

const settle = async (fixture: { whenStable(): Promise<unknown>; detectChanges(): void }) => {
  await new Promise((resolve) => setTimeout(resolve));
  await fixture.whenStable();
  fixture.detectChanges();
};

async function list() {
  TestBed.overrideComponent(ScriptsListComponent, { set: { styleUrl: undefined } });
  const fixture = TestBed.createComponent(ScriptsListComponent);
  fixture.detectChanges();
  await settle(fixture);
  const el = fixture.nativeElement as HTMLElement;
  const row = (name: string) => el.querySelector(`li[data-file$="/${name}.md"]`)!;
  const field = (name: string, css: string) => row(name).querySelector(css)?.textContent?.trim();
  const button = (label: string) =>
    el.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!;
  return { fixture, el, field, button };
}

describe("ScriptsListComponent", () => {
  it("lists each script with its output, triggers, trust and reason", async () => {
    const { el, field } = await list();
    expect(el.querySelectorAll("li")).toHaveLength(4);
    expect(field("summarize", ".name")).toBe("summarize");
    expect(field("summarize", ".description")).toBe("Summarize the note");
    expect(field("summarize", ".output")).toBe("show");
    expect(field("summarize", ".trust")).toBe("Trusted");
    expect(field("summarize", ".triggers")).toBeUndefined();
    expect(field("summarize", ".reason")).toBeUndefined();
    expect(field("triage", ".output")).toBe("append → Triage.md");
    expect(field("triage", ".triggers")).toBe("watch: Inbox, schedule: runs in poimen");
    expect(field("triage", ".trust")).toBe("Changed since trusted");
    expect(field("other", ".trust")).toBe("Not trusted");
    expect(field("other", ".reason")).toBe(COPILOT);
    expect(field("broken", ".reason")).toBe("invalid: tools: must be an array of tool names");
    expect(field("broken", ".output")).toBeUndefined();
  });

  const watching = (over: Partial<ScriptInfo>) =>
    script({ name: "triage", file: ".agents/scripts/triage.md", watch: ["Inbox"], ...over });

  it("shows whether a folder trigger is active, off or why it is not eligible", async () => {
    const text = "the vault is no Git repository, so there is no review branch to run on";
    invoke.mockImplementation(async () => [
      watching({ triggerReason: reason("no-git", {}, text) }),
      script({ watch: ["Clips"], triggerActive: true, triggerTrusted: true }),
    ]);
    const { fixture, field } = await list();
    expect(field("triage", ".folder-trigger")).toBe(`Not eligible: ${text}`);
    expect(field("summarize", ".folder-trigger")).toBe("Active");

    triggersEnabled.set(false);
    await settle(fixture);
    expect(field("summarize", ".folder-trigger")).toBe(
      "Off: folder triggers are switched off in the settings",
    );
  });

  it("shows the English text of the core for a reason it does not know", async () => {
    const unknown = reason("from-a-newer-core", {}, "the moon is in the way");
    invoke.mockImplementation(async () => [
      script({ runnable: false, reason: unknown, blocked: unknown }),
      watching({ triggerReason: unknown }),
    ]);
    const { field } = await list();
    expect(field("summarize", ".reason")).toBe("the moon is in the way");
    expect(field("triage", ".folder-trigger")).toBe("Not eligible: the moon is in the way");
  });

  it("shows no folder trigger state without a watch entry", async () => {
    const { field } = await list();
    expect(field("summarize", ".folder-trigger")).toBeUndefined();
    expect(field("summarize", ".last-run")).toBeUndefined();
  });

  it("shows the last triggered run with its reason and links to its review branch", async () => {
    invoke.mockImplementation(async () => [watching({ triggerActive: true }), script()]);
    results.set({
      ".agents/scripts/triage.md": {
        state: "done",
        file: "Inbox/a.md",
        reason: null,
        branch: "claude/script-triage-1",
      },
      ".agents/scripts/summarize.md": {
        state: "failed",
        file: "Inbox/b.md",
        reason: reason("run-ended", { status: "timeout" }, "the run ended timeout"),
        branch: null,
      },
    });
    const { field, button } = await list();
    expect(field("triage", ".last-run")).toBe("Finished on Inbox/a.md");
    expect(field("summarize", ".last-run")).toBe("Failed on Inbox/b.md: the run ended timeout");
    expect(button("Review the changes of summarize")).toBeNull();
    button("Review the changes of triage").click();
    expect(openReview).toHaveBeenCalledWith("claude/script-triage-1");
  });

  it("starts the run flow with Run", async () => {
    const { fixture, button } = await list();
    button("Run summarize").click();
    await settle(fixture);
    expect(invoke).toHaveBeenCalledWith("script_run", {
      file: ".agents/scripts/summarize.md",
      fileArg: null,
      selection: null,
      inputs: {},
    });
  });

  it("disables Run of a script that nothing would let run", async () => {
    const { button } = await list();
    expect(button("Run other").disabled).toBe(true);
    expect(button("Run broken").disabled).toBe(true);
    expect(button("Run triage").disabled).toBe(false);
  });

  it("shows a loading state until the list is read", async () => {
    invoke.mockImplementation(() => new Promise(() => undefined));
    const { el } = await list();
    expect(el.querySelector('[role="status"] hx-skeleton')).not.toBeNull();
    expect(el.textContent).not.toContain("No agent scripts");
  });

  it("names the next action when there is no script", async () => {
    invoke.mockImplementation(async () => []);
    const { el } = await list();
    expect(el.textContent).toContain("No agent scripts");
    expect(el.querySelector("hx-skeleton")).toBeNull();
    el.querySelector<HTMLButtonElement>("button.create")!.click();
    expect(TestBed.inject(ScriptsService).nameRequest()).toBe(true);
  });

  it("shows that the list failed and reads it again with Retry", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    invoke.mockImplementation(async () => {
      throw new Error("boom");
    });
    const { fixture, el } = await list();
    expect(el.querySelector("hx-message")?.textContent).toContain("could not be listed");
    expect(el.textContent).not.toContain("No agent scripts");

    invoke.mockImplementation(async () => structuredClone(SCRIPTS));
    el.querySelector<HTMLButtonElement>("button.retry")!.click();
    await settle(fixture);
    expect(el.querySelector("hx-message")).toBeNull();
    expect(el.querySelectorAll("li")).toHaveLength(4);
  });

  it("opens the file with Edit", async () => {
    const { fixture, button } = await list();
    button("Edit broken").click();
    await settle(fixture);
    expect(openPinned).toHaveBeenCalledWith("/v/.agents/scripts/broken.md");
  });
});

describe("ScriptNameDialogComponent", () => {
  async function submit(name: string) {
    document.body.innerHTML = "";
    TestBed.overrideComponent(ScriptNameDialogComponent, { set: { styleUrl: undefined } });
    const fixture = TestBed.createComponent(ScriptNameDialogComponent);
    fixture.autoDetectChanges();
    await settle(fixture);
    const input = document.querySelector<HTMLInputElement>('input[name="name"]')!;
    input.value = name;
    input.dispatchEvent(new Event("input"));
    document.querySelector("form")!.dispatchEvent(new Event("submit"));
    await settle(fixture);
  }
  /** The error the field shows at the name, wired to its input. */
  const error = () => {
    const input = document.querySelector('input[name="name"]')!;
    const shown = document.querySelector(".hx-field-error-shown")!;
    expect(input.getAttribute("aria-invalid")).toBe("true");
    expect(input.getAttribute("aria-describedby")).toContain(shown.id);
    return shown.textContent ?? "";
  };
  const created = () => invoke.mock.calls.filter((c) => c[0] === "create_file");

  it("shows why a name is refused and creates nothing", async () => {
    await submit("Not Valid");
    expect(error()).toContain("lowercase letters");
    expect(created()).toHaveLength(0);
  });

  it("shows that a name is taken and creates nothing", async () => {
    await submit("summarize");
    expect(error()).toContain("already exists");
    expect(created()).toHaveLength(0);
  });

  it("creates and opens a script with a free name", async () => {
    await submit(" translate ");
    expect(created()).toHaveLength(1);
    expect(openPinned).toHaveBeenCalledWith("/v/.agents/scripts/translate.md");
  });
});
