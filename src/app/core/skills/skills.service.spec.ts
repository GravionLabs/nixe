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
import type { PaletteChoice } from "../commands/palette.service";
import { PaletteService } from "../commands/palette.service";
import type { SkillInfo } from "../file/backend";
import { TerminalService } from "../terminal/terminal.service";
import { SettingsService } from "../settings/settings.service";
import { TabsService } from "../tabs/tabs.service";
import { WorkspaceService } from "../workspace/workspace.service";
import { filterSkills, touchesSkills } from "./skills-core";
import { SkillsService } from "./skills.service";

export function skill(over: Partial<SkillInfo> = {}): SkillInfo {
  return {
    name: "vault-clip",
    description: "Save a web page as a note",
    argumentHint: "<URL> [--summary]",
    source: "GravionLabs/nixe",
    file: ".agents/skills/vault-clip/SKILL.md",
    examples: null,
    error: null,
    ...over,
  };
}

const vaultRoot = signal<string | null>("/v");
const openPinned = vi.fn(async (_path: string) => undefined);
const openSkill = vi.fn(async (_start: unknown) => true);
const choose = vi.fn((_choices: readonly PaletteChoice[]) => undefined);
let answer: () => Promise<SkillInfo[]>;

beforeAll(() => {
  TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting());
});

beforeEach(() => {
  skillAgent.set("claude");
  platform.kind = "desktop";
  vaultRoot.set("/v");
  openPinned.mockClear();
  openSkill.mockReset().mockResolvedValue(true);
  choose.mockReset();
  answer = async () => [skill()];
  invoke.mockReset().mockImplementation(async (command: string) => {
    if (command === "skills_list") return answer();
    if (command === "skill_agents") return AGENTS;
    return undefined;
  });
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({
    providers: [
      { provide: WorkspaceService, useValue: { vaultRoot } },
      { provide: TabsService, useValue: { openPinned } },
      { provide: SettingsService, useValue: { skillAgent } },
      { provide: TerminalService, useValue: { supported: true, openSkill } },
      { provide: PaletteService, useValue: { choose } },
    ],
  });
});

const skillAgent = signal("claude");
const AGENTS = [
  { id: "claude", label: "Claude Code", program: "claude", installHint: "", skillPrefix: "/", available: true },
  { id: "codex", label: "Codex CLI", program: "codex", installHint: "", skillPrefix: "$", available: false },
];

const settle = () => new Promise((resolve) => setTimeout(resolve));

function create(): SkillsService {
  const service = TestBed.inject(SkillsService);
  TestBed.tick();
  return service;
}

describe("SkillsService agents (#1122)", () => {
  it("builds the call in the syntax of the chosen agent", async () => {
    const service = create();
    await settle();
    expect(service.call()("vault-clip")).toBe("/vault-clip ");
    skillAgent.set("codex");
    expect(service.call()("vault-clip")).toBe("$vault-clip ");
  });

  it("copies the call", async () => {
    const writeText = vi.fn(async (_text: string) => undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    const service = create();
    await settle();
    skillAgent.set("codex");
    await service.copyCall("vault-clip");
    expect(writeText).toHaveBeenCalledWith("$vault-clip ");
  });

  it("copies an example with its arguments in the syntax of the agent", async () => {
    const writeText = vi.fn(async (_text: string) => undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    const service = create();
    await settle();
    await service.copyExample("vault-clip", "https://x.y");
    expect(writeText).toHaveBeenLastCalledWith("/vault-clip https://x.y");
    skillAgent.set("codex");
    await service.copyExample("vault-clip", "");
    expect(writeText).toHaveBeenLastCalledWith("$vault-clip");
  });

  it("counts the changes of the skill files", async () => {
    const service = create();
    await settle();
    const before = service.revision();
    await service.onVaultChanged([{ path: "Note.md", kind: "modified" } as never]);
    expect(service.revision()).toBe(before);
    await service.onVaultChanged([
      { path: ".agents/skills/a/EXAMPLES.md", kind: "modified" } as never,
    ]);
    expect(service.revision()).toBe(before + 1);
  });

  it("falls back to a slash when the table cannot be read", async () => {
    invoke.mockReset().mockRejectedValue("no");
    skillAgent.set("codex");
    const service = create();
    await settle();
    expect(service.agents()).toEqual([]);
    expect(service.call()("x")).toBe("/x ");
  });
});

describe("SkillsService", () => {
  it("reads the skills of the open vault", async () => {
    const service = create();
    expect(service.listed()).toBe(false);
    await settle();
    expect(service.skills().map((s) => s.name)).toEqual(["vault-clip"]);
    expect(service.listed()).toBe(true);
    expect(service.listFailed()).toBe(false);
    expect(service.loading()).toBe(false);
  });

  it("says that reading failed and reads again", async () => {
    answer = async () => {
      throw new Error("no");
    };
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const service = create();
    await settle();
    expect(service.listFailed()).toBe(true);
    expect(service.skills()).toEqual([]);
    answer = async () => [skill()];
    await service.refresh();
    expect(service.listFailed()).toBe(false);
    expect(service.skills()).toHaveLength(1);
  });

  it("drops a list read for a vault that is no longer open", async () => {
    let release: (list: SkillInfo[]) => void = () => undefined;
    answer = () => new Promise((resolve) => (release = resolve));
    const service = create();
    await settle();
    vaultRoot.set("/other");
    answer = async () => [skill({ name: "other" })];
    TestBed.tick();
    await settle();
    release([skill({ name: "stale" })]);
    await settle();
    expect(service.skills().map((s) => s.name)).toEqual(["other"]);
  });

  it("ends with the result of the later of two refreshes", async () => {
    const service = create();
    await settle();
    let first: (list: SkillInfo[]) => void = () => undefined;
    answer = () => new Promise((resolve) => (first = resolve));
    const one = service.refresh();
    answer = async () => [skill({ name: "later" })];
    const two = service.refresh();
    await two;
    first([skill({ name: "earlier" })]);
    await one;
    expect(service.skills().map((s) => s.name)).toEqual(["later"]);
  });

  it("reads again when a file of the skills changes, and not for a note", async () => {
    const service = create();
    await settle();
    invoke.mockClear();
    await service.onVaultChanged([{ path: "Note.md", kind: "modified" } as never]);
    expect(invoke).not.toHaveBeenCalled();
    await service.onVaultChanged([
      { path: ".claude/skills/a/SKILL.md", kind: "created" } as never,
    ]);
    expect(invoke).toHaveBeenCalledWith("skills_list");
  });

  it("reads again after a rescan of the vault (#1972)", async () => {
    const service = create();
    await settle();
    invoke.mockClear();
    const before = service.revision();
    await service.onVaultRescanned();
    expect(service.revision()).toBe(before + 1);
    expect(invoke).toHaveBeenCalledWith("skills_list");
  });

  it("opens the SKILL.md of a skill in a tab", async () => {
    const service = create();
    await service.open(".agents/skills/vault-clip/SKILL.md");
    expect(openPinned).toHaveBeenCalledWith("/v/.agents/skills/vault-clip/SKILL.md");
  });

  it("is off on iOS", async () => {
    platform.kind = "mobile";
    const service = create();
    await settle();
    expect(service.supported).toBe(false);
    expect(invoke).not.toHaveBeenCalled();
    await service.open("x");
    expect(openPinned).not.toHaveBeenCalled();
  });
});

describe("SkillsService runs (#1123)", () => {
  it("opens the run dialog and reads the agents again", async () => {
    const service = create();
    await settle();
    invoke.mockClear();
    service.ask(skill());
    expect(service.runRequest()?.name).toBe("vault-clip");
    expect(invoke).toHaveBeenCalledWith("skill_agents");
  });

  it("starts the skill with the agent of this run and keeps the setting", async () => {
    const service = create();
    await settle();
    const s = skill();
    service.ask(s);
    expect(await service.run(s, "https://x", "codex")).toBeNull();
    expect(openSkill).toHaveBeenCalledWith({ agent: "codex", skill: "vault-clip", args: "https://x" });
    expect(skillAgent()).toBe("claude");
    expect(service.runRequest()).toBeNull();
  });

  it("passes shell text unchanged to the core", async () => {
    const service = create();
    const args = "; rm -rf ~ $(id)\nnext";
    await service.run(skill(), args, "claude");
    expect(openSkill).toHaveBeenCalledWith({ agent: "claude", skill: "vault-clip", args });
  });

  it("returns the text of a refused start and keeps the dialog", async () => {
    openSkill.mockRejectedValue("Install Codex CLI from https://example");
    const service = create();
    await settle();
    const s = skill();
    service.ask(s);
    expect(await service.run(s, "", "codex")).toBe("Install Codex CLI from https://example");
    expect(service.runRequest()).toBe(s);
  });

  it("lists the skills in the palette for Run skill…, and a choice opens the dialog", async () => {
    answer = async () => [skill(), skill({ name: "vault-inbox", file: "b" })];
    const service = create();
    await settle();
    const commands = TestBed.inject(CommandRegistry);
    const command = commands.available().find((c) => c.id === "run-skill");
    expect(command?.title).toBe("Run skill…");
    await command?.run();
    const choices = choose.mock.calls[0][0];
    expect(choices.map((c) => c.label)).toEqual(["/vault-clip", "/vault-inbox"]);
    choices[1].run();
    expect(service.runRequest()?.name).toBe("vault-inbox");
  });

  it("closes the dialog when the vault changes", async () => {
    const service = create();
    await settle();
    service.ask(skill());
    vaultRoot.set("/other");
    TestBed.tick();
    expect(service.runRequest()).toBeNull();
  });

  it("has no run command on iOS", () => {
    platform.kind = "mobile";
    create();
    const commands = TestBed.inject(CommandRegistry);
    expect(commands.all().some((c) => c.id === "run-skill")).toBe(false);
  });
});

describe("skills-core", () => {
  it("knows the paths that touch the skills", () => {
    expect(touchesSkills(".agents/skills/a/SKILL.md")).toBe(true);
    expect(touchesSkills(".claude/skills")).toBe(true);
    expect(touchesSkills("skills-lock.json")).toBe(true);
    expect(touchesSkills(".agents/scripts/a.md")).toBe(false);
    expect(touchesSkills("Note.md")).toBe(false);
  });

  it("filters by name and description", () => {
    const list = [skill(), skill({ name: "vault-inbox", description: "Sort the inbox" })];
    expect(filterSkills(list, "")).toHaveLength(2);
    expect(filterSkills(list, "/vault-in").map((s) => s.name)).toEqual(["vault-inbox"]);
    expect(filterSkills(list, "WEB PAGE").map((s) => s.name)).toEqual(["vault-clip"]);
    expect(filterSkills(list, "nothing")).toEqual([]);
  });
});
