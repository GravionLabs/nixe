// @vitest-environment jsdom
import "@angular/compiler";
import { signal } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));

import type { SkillInfo } from "../../core/file/backend";
import { HxTooltip } from "@gravionlabs/helix-ui";
import { pressArrow } from "../../../testing/list-keys";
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
const activeTab = signal({ view: signal<string | null>(null), skill: signal<string | null>(null) });
const update = vi.fn();
const skillAgent = signal("claude");
const lockAvailable = signal(false);
const terminal = { supported: true, openSkill: vi.fn() };
let answer: () => Promise<SkillInfo[]>;

beforeAll(() => {
  TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting());
});

beforeEach(() => {
  openPinned.mockClear();
  openSkill.mockClear();
  activeTab.set({ view: signal(null), skill: signal(null) });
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
    return undefined;
  });
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({
    providers: [
      { provide: WorkspaceService, useValue: { vaultRoot: signal("/v") } },
      { provide: TabsService, useValue: { openPinned, openSkill, activeTab } },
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
  it("shows only the call, the run button and a warning for a broken skill (#1161)", async () => {
    const { el, row } = await list();
    expect(el.querySelectorAll("li")).toHaveLength(3);
    expect(row("vault-clip").querySelector(".call")?.textContent?.trim()).toBe("/vault-clip");
    expect(row("vault-clip").textContent).not.toContain("web page");
    expect(row("vault-clip").textContent).not.toContain("GravionLabs");
    expect(row("vault-clip").querySelector(".warning")).toBeNull();
    expect(row("broken").querySelector(".warning")).not.toBeNull();
    expect(row("broken").textContent).not.toContain("frontmatter");
    expect(row("weekly").querySelectorAll("button")).toHaveLength(2);
  });

  it("has no Copy call, Open, origin or examples in the sidebar", async () => {
    const { el } = await list();
    expect(el.querySelector("button.copy, button.open, button.toggle-examples, .origin, .examples")).toBeNull();
  });

  it("gives the description as the tooltip of the row", async () => {
    const { fixture, row } = await list();
    const call = row("weekly").querySelector<HTMLElement>("button.call")!;
    const tip = fixture.debugElement.query((d) => d.nativeElement === call).injector.get(HxTooltip);
    expect(tip.text()).toBe("Collect the week");
  });

  it("opens the skill tab on click and Enter", async () => {
    const { row } = await list();
    const call = row("weekly").querySelector<HTMLButtonElement>("button.call")!;
    call.click();
    expect(openSkill).toHaveBeenCalledWith(".claude/skills/weekly/SKILL.md");
    expect(call.tagName).toBe("BUTTON"); // a button: Enter fires click natively
  });

  it("marks the row of the skill in the active tab as selected", async () => {
    const { fixture, row } = await list();
    expect(row("weekly").classList.contains("selected")).toBe(false);
    activeTab.set({ view: signal("skill"), skill: signal(".claude/skills/weekly/SKILL.md") });
    fixture.detectChanges();
    expect(row("weekly").classList.contains("selected")).toBe(true);
    expect(row("vault-clip").classList.contains("selected")).toBe(false);
  });

  it("moves between rows with the arrow keys", async () => {
    const { el } = await list();
    document.body.append(el);
    const calls = [...el.querySelectorAll<HTMLButtonElement>("button.call")];
    calls[0]!.focus();
    pressArrow(calls[0]!, "ArrowDown");
    expect(document.activeElement).toBe(calls[1]);
  });

  it("opens the run dialog of the row with the run button (#1123)", async () => {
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
});
