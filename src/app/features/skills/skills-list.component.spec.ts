// @vitest-environment jsdom
import "@angular/compiler";
import { signal } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));

import type { SkillInfo } from "../../core/file/backend";
import { SettingsService } from "../../core/settings/settings.service";
import { SkillsService } from "../../core/skills/skills.service";
import { TabsService } from "../../core/tabs/tabs.service";
import { TerminalService } from "../../core/terminal/terminal.service";
import { VaultSkillsService } from "../../core/workspace/vault-skills.service";
import { WorkspaceService } from "../../core/workspace/workspace.service";
import { SkillsListComponent } from "./skills-list.component";

const skill = (over: Partial<SkillInfo> = {}): SkillInfo => ({
  name: "vault-clip",
  description: "Save a web page as a note",
  argumentHint: "<URL> [--summary]",
  source: "GravionLabs/nixe",
  file: ".agents/skills/vault-clip/SKILL.md",
  examples: null,
  error: null,
  ...over,
});

const SKILLS: SkillInfo[] = [
  skill(),
  skill({
    name: "weekly",
    description: "Collect the week",
    argumentHint: null,
    source: null,
    file: ".claude/skills/weekly/SKILL.md",
  }),
  skill({
    name: "broken",
    description: null,
    argumentHint: null,
    source: null,
    file: ".claude/skills/broken/SKILL.md",
    error: "frontmatter: name is missing",
  }),
];

const openPinned = vi.fn(async (_path: string) => undefined);
const openSkill = vi.fn();
const update = vi.fn();
const skillAgent = signal("claude");
const lockAvailable = signal(false);
const terminal = { supported: true, openSkill: vi.fn() };
let answer: () => Promise<SkillInfo[]>;
let examplesText = "";
const EXAMPLES_FILE = ".agents/skills/vault-clip/EXAMPLES.md";

beforeAll(() => {
  TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting());
});

beforeEach(() => {
  openPinned.mockClear();
  update.mockClear();
  lockAvailable.set(false);
  terminal.supported = true;
  skillAgent.set("claude");
  answer = async () => structuredClone(SKILLS);
  invoke.mockReset().mockImplementation(async (command: string) => {
    if (command === "skills_list") return answer();
    if (command === "skill_agents")
      return [
        { id: "claude", label: "Claude Code", program: "claude", installHint: "", skillPrefix: "/", available: true },
        { id: "codex", label: "Codex CLI", program: "codex", installHint: "", skillPrefix: "$", available: true },
      ];
    if (command === "read_text_file") return examplesText;
    return undefined;
  });
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({
    providers: [
      { provide: WorkspaceService, useValue: { vaultRoot: signal("/v") } },
      { provide: TabsService, useValue: { openPinned, openSkill } },
      { provide: SettingsService, useValue: { skillAgent } },
      { provide: VaultSkillsService, useValue: { available: lockAvailable, update } },
      { provide: TerminalService, useValue: terminal },
    ],
  });
});

const settle = async (fixture: { whenStable(): Promise<unknown>; detectChanges(): void }) => {
  await new Promise((resolve) => setTimeout(resolve));
  await fixture.whenStable();
  fixture.detectChanges();
};

async function list(wait = true) {
  TestBed.overrideComponent(SkillsListComponent, { set: { styleUrl: undefined } });
  const fixture = TestBed.createComponent(SkillsListComponent);
  fixture.detectChanges();
  if (wait) await settle(fixture);
  const el = fixture.nativeElement as HTMLElement;
  const row = (name: string) => el.querySelector(`li[data-file*="/${name}/"]`)!;
  return { fixture, el, row };
}

describe("SkillsListComponent", () => {
  it("lists each skill with call, description, hint and origin", async () => {
    const { el, row } = await list();
    expect(el.querySelectorAll("li")).toHaveLength(3);
    expect(row("vault-clip").querySelector(".call")?.textContent).toBe("/vault-clip");
    expect(row("vault-clip").querySelector(".description")?.textContent).toContain("web page");
    expect(row("vault-clip").querySelector(".hint")?.textContent).toBe("<URL> [--summary]");
    expect(row("vault-clip").querySelector(".origin")?.textContent).toContain("GravionLabs/nixe");
    expect(row("weekly").querySelector(".hint")).toBeNull();
    expect(row("weekly").querySelector(".origin")?.textContent).toContain("Local");
  });

  it("opens the tab of a skill from its call (#1159)", async () => {
    const { row } = await list();
    row("weekly").querySelector<HTMLButtonElement>("button.call")!.click();
    expect(openSkill).toHaveBeenCalledWith(".claude/skills/weekly/SKILL.md");
  });

  it("shows the error of a skill", async () => {
    const { row } = await list();
    expect(row("broken").querySelector(".reason")?.textContent).toBe("frontmatter: name is missing");
    expect(row("weekly").querySelector(".reason")).toBeNull();
  });

  it("copies the call in the syntax of the chosen agent", async () => {
    const writeText = vi.fn(async (_text: string) => undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    const { fixture, row } = await list();
    const copy = () => row("vault-clip").querySelector<HTMLButtonElement>("button.copy")!.click();
    copy();
    expect(writeText).toHaveBeenLastCalledWith("/vault-clip ");
    skillAgent.set("codex");
    fixture.detectChanges();
    copy();
    expect(writeText).toHaveBeenLastCalledWith("$vault-clip ");
  });

  it("opens the SKILL.md of the row", async () => {
    const { el } = await list();
    el.querySelector<HTMLButtonElement>('button[aria-label="Open /weekly"]')!.click();
    expect(openPinned).toHaveBeenCalledWith("/v/.claude/skills/weekly/SKILL.md");
  });

  it("opens the run dialog of the row with Run… (#1123)", async () => {
    const { el } = await list();
    el.querySelector<HTMLButtonElement>('button[aria-label="Run weekly"]')!.click();
    expect(TestBed.inject(SkillsService).runRequest()?.name).toBe("weekly");
  });

  it("has no Run… without a terminal", async () => {
    terminal.supported = false;
    const { el } = await list();
    expect(el.querySelector("button.run")).toBeNull();
  });

  it("spans the sidebar with the fluid filter and a short placeholder (#1158)", async () => {
    const { el } = await list();
    const input = el.querySelector<HTMLInputElement>("input.filter")!;
    expect(input.hasAttribute("fluid")).toBe(true);
    expect(input.placeholder).toBe("Filter skills");
  });

  it("narrows the rows by name and description", async () => {
    const { fixture, el } = await list();
    const input = el.querySelector<HTMLInputElement>("input.filter")!;
    input.value = "week";
    input.dispatchEvent(new Event("input"));
    fixture.detectChanges();
    expect([...el.querySelectorAll(".call")].map((c) => c.textContent)).toEqual(["/weekly"]);
    input.value = "web page";
    input.dispatchEvent(new Event("input"));
    fixture.detectChanges();
    expect([...el.querySelectorAll(".call")].map((c) => c.textContent)).toEqual(["/vault-clip"]);
    input.value = "zzz";
    input.dispatchEvent(new Event("input"));
    fixture.detectChanges();
    expect(el.querySelectorAll("li")).toHaveLength(0);
    expect(el.textContent).toContain("No skill matches");
  });

  it("shows placeholders while the list is first read", async () => {
    answer = () => new Promise(() => undefined);
    const { el } = await list();
    expect(el.querySelector('[aria-label="Loading skills"]')).not.toBeNull();
    expect(el.querySelectorAll("li")).toHaveLength(0);
  });

  it("says that there is no skill, and offers the update only with a lock", async () => {
    answer = async () => [];
    const { fixture, el } = await list();
    expect(el.textContent).toContain("No skills in");
    expect(el.querySelector("button.update")).toBeNull();
    lockAvailable.set(true);
    fixture.detectChanges();
    el.querySelector<HTMLButtonElement>("button.update")!.click();
    expect(update).toHaveBeenCalled();
  });

  it("says that reading failed and reads again with Retry", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    answer = async () => {
      throw new Error("no");
    };
    const { fixture, el } = await list();
    expect(el.textContent).toContain("The skills could not be listed.");
    answer = async () => structuredClone(SKILLS);
    el.querySelector<HTMLButtonElement>("button.retry")!.click();
    await settle(fixture);
    expect(el.querySelectorAll("li")).toHaveLength(3);
    expect(TestBed.inject(SkillsService).listFailed()).toBe(false);
  });

  describe("examples (#1124)", () => {
    const text = [
      "## Clip a page",
      "",
      "```",
      "/vault-clip https://example.org --summary",
      "```",
      "",
      "Saves it.",
      "",
      "## Another skill",
      "",
      "```",
      "/weekly",
      "```",
      "",
      "## Plain",
      "",
      "```",
      "vault-clip x",
      "```",
      "",
      "<script>alert(1)</script>",
    ].join("\n");

    beforeEach(() => {
      examplesText = text;
      answer = async () => [
        skill({ examples: EXAMPLES_FILE }),
        skill({
          name: "weekly",
          file: ".claude/skills/weekly/SKILL.md",
          source: null,
        }),
      ];
    });

    const expand = async () => {
      const result = await list();
      result.row("vault-clip").querySelector<HTMLButtonElement>("button.toggle-examples")!.click();
      await settle(result.fixture);
      return result;
    };

    it("has an expand control only for a skill with EXAMPLES.md", async () => {
      const { row } = await list();
      expect(row("vault-clip").querySelector("button.toggle-examples")).not.toBeNull();
      expect(row("weekly").querySelector("button.toggle-examples")).toBeNull();
    });

    it("reads the examples lazily and renders them sanitized", async () => {
      const open = await expand();
      expect(invoke).toHaveBeenCalledWith("read_text_file", { path: `/v/${EXAMPLES_FILE}` });
      const region = open.row("vault-clip").querySelector(".examples")!;
      expect(region.querySelector("h2")?.textContent).toBe("Clip a page");
      expect(region.innerHTML).not.toContain("<script");
    });

    it("reads nothing before the row is expanded", async () => {
      await list();
      expect(invoke).not.toHaveBeenCalledWith("read_text_file", expect.anything());
    });

    it("gives Copy and Run only to the call lines of the skill", async () => {
      const { row } = await expand();
      expect(row("vault-clip").querySelectorAll("button.example-copy")).toHaveLength(1);
      expect(row("vault-clip").querySelectorAll("button.example-run")).toHaveLength(1);
    });

    it("copies in the syntax of the chosen agent and runs with the arguments", async () => {
      const writeText = vi.fn(async (_text: string) => undefined);
      Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
      const { fixture, row } = await expand();
      const copy = () => row("vault-clip").querySelector<HTMLButtonElement>("button.example-copy")!.click();
      copy();
      expect(writeText).toHaveBeenLastCalledWith("/vault-clip https://example.org --summary");
      skillAgent.set("codex");
      fixture.detectChanges();
      copy();
      expect(writeText).toHaveBeenLastCalledWith("$vault-clip https://example.org --summary");
      row("vault-clip").querySelector<HTMLButtonElement>("button.example-run")!.click();
      const service = TestBed.inject(SkillsService);
      expect(service.runRequest()?.name).toBe("vault-clip");
      expect(service.runArgs()).toBe("https://example.org --summary");
    });

    it("shows a change of EXAMPLES.md in the open row", async () => {
      const { fixture, row } = await expand();
      examplesText = "## New example\n\n```\n/vault-clip other\n```\n";
      await TestBed.inject(SkillsService).onVaultChanged([
        { path: EXAMPLES_FILE, kind: "modified" } as never,
      ]);
      await settle(fixture);
      expect(row("vault-clip").querySelector(".examples h2")?.textContent).toBe("New example");
    });

    it("says why the examples cannot be read", async () => {
      invoke.mockImplementation(async (command: string) => {
        if (command === "skills_list") return answer();
        if (command === "read_text_file") throw new Error("gone");
        return [];
      });
      const { row } = await expand();
      expect(row("vault-clip").querySelector(".examples .reason")).not.toBeNull();
    });
  });
});
