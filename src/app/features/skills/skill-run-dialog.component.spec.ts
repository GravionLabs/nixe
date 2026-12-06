// @vitest-environment jsdom
import "@angular/compiler";
import { getDebugNode, signal } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { HxSelect } from "@gravionlabs/helix-ui";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import type { SkillAgentInfo, SkillInfo } from "../../core/file/backend";
import { SettingsService } from "../../core/settings/settings.service";
import { SkillsService } from "../../core/skills/skills.service";
import { SkillRunDialogComponent } from "./skill-run-dialog.component";

const SKILL: SkillInfo = {
  name: "vault-clip",
  description: "Save a web page as a note",
  argumentHint: "<URL> [--summary]",
  source: "GravionLabs/nixe",
  file: ".agents/skills/vault-clip/SKILL.md",
  examples: null,
  error: null,
};

const AGENTS: SkillAgentInfo[] = [
  { id: "claude", label: "Claude Code", program: "claude", installHint: "", skillPrefix: "/", available: true },
  {
    id: "codex",
    label: "Codex CLI",
    program: "codex",
    installHint: "Install Codex CLI from https://example",
    skillPrefix: "$",
    available: false,
  },
];

const runRequest = signal<SkillInfo | null>(null);
const runArgs = signal("");
const agents = signal<SkillAgentInfo[]>(AGENTS);
const skillAgent = signal("claude");
const run = vi.fn(async (_skill: SkillInfo, _args: string, _agent: string): Promise<string | null> => null);

beforeAll(() => TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting()));

beforeEach(() => {
  document.body.innerHTML = "";
  runRequest.set(SKILL);
  runArgs.set("");
  agents.set(AGENTS);
  skillAgent.set("claude");
  run.mockReset().mockResolvedValue(null);
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({
    providers: [
      { provide: SkillsService, useValue: { runRequest, runArgs, agents, run } },
      { provide: SettingsService, useValue: { skillAgent } },
    ],
  });
});

async function open() {
  TestBed.overrideComponent(SkillRunDialogComponent, { set: { styleUrl: undefined } });
  const fixture = TestBed.createComponent(SkillRunDialogComponent);
  fixture.autoDetectChanges();
  await fixture.whenStable();
  const args = document.querySelector<HTMLInputElement>("input.args")!;
  // The dialog renders in an overlay outside the fixture: its select is found in the document.
  const select = getDebugNode(document.querySelector("hx-select"))!.injector.get(HxSelect<string>);
  const submit = async () => {
    document.querySelector<HTMLFormElement>("#skill-run-form")!.requestSubmit();
    await fixture.whenStable();
  };
  return { fixture, args, select, submit };
}

const type = (field: HTMLInputElement, value: string) => {
  field.value = value;
  field.dispatchEvent(new Event("input"));
};

describe("SkillRunDialogComponent", () => {
  it("shows the skill, the agent of the settings and the hint as placeholder", async () => {
    const { args, select } = await open();
    expect(document.body.textContent).toContain("Run /vault-clip");
    expect(document.body.textContent).toContain("Save a web page as a note");
    expect(select.value()).toBe("claude");
    expect(args.placeholder).toBe("<URL> [--summary]");
    expect(args.value).toBe("");
  });

  it("runs with the typed arguments, unchanged, and the agent of the settings", async () => {
    const { args, submit } = await open();
    type(args, "; rm -rf ~ $(id)");
    await submit();
    expect(run).toHaveBeenCalledWith(SKILL, "; rm -rf ~ $(id)", "claude");
  });

  it("starts with the arguments of an example (#1124)", async () => {
    runArgs.set("https://example.org --summary");
    const { args, submit } = await open();
    expect(args.value).toBe("https://example.org --summary");
    await submit();
    expect(run).toHaveBeenCalledWith(SKILL, "https://example.org --summary", "claude");
  });

  it("runs without arguments", async () => {
    const { submit } = await open();
    await submit();
    expect(run).toHaveBeenCalledWith(SKILL, "", "claude");
  });

  it("changes the agent for this run only and shows the install hint of a missing one", async () => {
    const { fixture, select, submit } = await open();
    expect(document.body.textContent).not.toContain("Install Codex CLI");
    select.value.set("codex");
    await fixture.whenStable();
    expect(document.body.textContent).toContain("Install Codex CLI from https://example");
    await submit();
    expect(run).toHaveBeenCalledWith(SKILL, "", "codex");
    expect(skillAgent()).toBe("claude");
  });

  it("keeps the dialog open with the text of a refused start", async () => {
    run.mockResolvedValue("Install Codex CLI from https://example");
    const { submit } = await open();
    await submit();
    expect(document.querySelector("hx-message")?.textContent).toContain("Install Codex CLI");
    expect(runRequest()).toBe(SKILL);
  });

  it("closes with Cancel and starts nothing", async () => {
    await open();
    document.querySelector<HTMLElement>("button.cancel")!.click();
    expect(runRequest()).toBeNull();
    expect(run).not.toHaveBeenCalled();
  });

  it("lists an agent the table lacks so the select is never empty", async () => {
    agents.set([]);
    skillAgent.set("gone");
    const { select } = await open();
    expect(select.value()).toBe("gone");
  });
});
