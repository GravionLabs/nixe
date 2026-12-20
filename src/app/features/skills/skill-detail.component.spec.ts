// @vitest-environment jsdom
import "@angular/compiler";
import { signal } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
const openUrl = vi.hoisted(() => vi.fn());
const openPath = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl, openPath }));

import type { SkillInfo } from "../../core/file/backend";
import { SettingsService } from "../../core/settings/settings.service";
import { SkillsService } from "../../core/skills/skills.service";
import { CURRENT_TAB, TabsService } from "../../core/tabs/tabs.service";
import { TerminalService } from "../../core/terminal/terminal.service";
import { WorkspaceService } from "../../core/workspace/workspace.service";
import { SkillDetailComponent } from "./skill-detail.component";

const FILE = ".agents/skills/vault-clip/SKILL.md";
const skill = (over: Partial<SkillInfo> = {}): SkillInfo => ({
  name: "vault-clip",
  description: "Save a web page as a note",
  argumentHint: "<URL>",
  source: "GravionLabs/nixe",
  file: FILE,
  examples: ".agents/skills/vault-clip/EXAMPLES.md",
  error: null,
  ...over,
});

const terminal = { supported: true, openSkill: vi.fn() };
const tabsStub = {
  openPinned: vi.fn(),
  openPreview: vi.fn(async () => {}),
  notice: signal(""),
  closeTab: vi.fn(),
  panes: () => [{ id: "p1", tabs: [{ id: "t1" }] }],
};
let list: SkillInfo[];
let examplesText = "";
let skillText = "";
const file = signal<string | null>(FILE);

beforeAll(() => {
  TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting());
});

beforeEach(() => {
  file.set(FILE);
  terminal.supported = true;
  list = [skill()];
  examplesText = "## Clip\n\n```\n/vault-clip https://a.example\n```\n";
  invoke.mockReset().mockImplementation(async (command: string, args?: unknown) => {
    if (command === "skills_list") return structuredClone(list);
    if (command === "skill_agents") return [];
    if (command === "read_text_file")
      return (args as { path?: string } | undefined)?.path?.endsWith("SKILL.md")
        ? skillText
        : examplesText;
    return undefined;
  });
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({
    providers: [
      { provide: WorkspaceService, useValue: { vaultRoot: signal("/v") } },
      { provide: TabsService, useValue: tabsStub },
      { provide: SettingsService, useValue: { skillAgent: signal("claude") } },
      { provide: TerminalService, useValue: terminal },
      { provide: CURRENT_TAB, useValue: { id: "t1", skill: file } },
    ],
  });
});

const settle = async (fixture: { whenStable(): Promise<unknown>; detectChanges(): void }) => {
  await new Promise((resolve) => setTimeout(resolve));
  await fixture.whenStable();
  fixture.detectChanges();
};

async function detail() {
  TestBed.overrideComponent(SkillDetailComponent, { set: { styleUrl: undefined } });
  const fixture = TestBed.createComponent(SkillDetailComponent);
  fixture.detectChanges();
  await settle(fixture);
  return { fixture, el: fixture.nativeElement as HTMLElement };
}

describe("SkillDetailComponent", () => {
  it("shows call, hint, origin, description and the actions", async () => {
    const { el } = await detail();
    expect(el.querySelector(".call")?.textContent).toBe("/vault-clip");
    expect(el.querySelector(".hint")?.textContent).toBe("<URL>");
    expect(el.querySelector(".origin")?.textContent).toContain("GravionLabs/nixe");
    expect(el.querySelector(".description")?.textContent).toContain("web page");
    expect(el.querySelector("button.run")).not.toBeNull();
    expect(el.querySelector("button.copy")).not.toBeNull();
    expect(el.querySelector("button.open")).not.toBeNull();
  });

  it("shows Local, the error, and no Run without a terminal", async () => {
    terminal.supported = false;
    list = [skill({ source: null, error: "frontmatter: broken" })];
    const { el } = await detail();
    expect(el.querySelector(".origin")?.textContent).toContain("Local");
    expect(el.querySelector("hx-message.reason")?.textContent).toContain("frontmatter: broken");
    expect(el.querySelector("button.run")).toBeNull();
  });

  it("shows the examples directly, with Copy and Run per call", async () => {
    const { el } = await detail();
    expect(el.querySelector(".examples")).not.toBeNull();
    expect(el.querySelector(".md")?.textContent).toContain("Clip");
    expect(el.querySelectorAll("button.example-copy")).toHaveLength(1);
    expect(el.querySelectorAll("button.example-run")).toHaveLength(1);
  });

  it("shows no examples section without EXAMPLES.md", async () => {
    list = [skill({ examples: null })];
    const { el } = await detail();
    expect(el.querySelector(".examples")).toBeNull();
  });

  it("reads the examples again when the skill folders change", async () => {
    const { fixture, el } = await detail();
    examplesText = "## Other\n";
    list = [skill({ description: "New text" })];
    await TestBed.inject(SkillsService).onVaultChanged([{ path: ".agents/skills/vault-clip/SKILL.md", kind: "modified" } as never]);
    await settle(fixture);
    expect(el.querySelector(".description")?.textContent).toContain("New text");
    expect(el.querySelector(".md")?.textContent).toContain("Other");
  });

  it("shows the instructions collapsed, and the body without frontmatter once expanded", async () => {
    skillText = "---\nname: vault-clip\ndescription: Save\n---\n\n# Steps\n\nDo <script>alert(1)</script>this.\n";
    const { fixture, el } = await detail();
    const toggle = el.querySelector("button.instructions-toggle") as HTMLButtonElement;
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(el.querySelector(".instructions-md")).toBeNull();
    toggle.click();
    await settle(fixture);
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    const md = el.querySelector(".instructions-md") as HTMLElement;
    expect(md.textContent).toContain("Steps");
    expect(md.textContent).not.toContain("description: Save");
    expect(md.innerHTML).not.toContain("<script");
  });

  it("reads the instructions again when a skill file changes while expanded", async () => {
    skillText = "# One\n";
    const { fixture, el } = await detail();
    (el.querySelector("button.instructions-toggle") as HTMLButtonElement).click();
    await settle(fixture);
    skillText = "# Two\n";
    await TestBed.inject(SkillsService).onVaultChanged([{ path: FILE, kind: "modified" } as never]);
    await settle(fixture);
    expect(el.querySelector(".instructions-md")?.textContent).toContain("Two");
  });

  it.each([
    ["examples", ".examples .md a"],
    ["instructions", ".instructions-md a"],
  ])("a relative and a web link in the %s do not navigate", async (_place, selector) => {
    openUrl.mockClear();
    tabsStub.openPreview.mockClear();
    const links = "[x](other.md) [web](https://example.com)\n";
    examplesText = links;
    skillText = links;
    const { fixture, el } = await detail();
    (el.querySelector("button.instructions-toggle") as HTMLButtonElement).click();
    await settle(fixture);
    invoke.mockImplementation(async (command: string) => command === "is_file");
    const [relative, web] = Array.from(el.querySelectorAll(selector)).map((link) => {
      const event = new MouseEvent("click", { bubbles: true, cancelable: true });
      link.dispatchEvent(event);
      return event.defaultPrevented;
    });
    expect(relative).toBe(true);
    expect(web).toBe(true);
    expect(openUrl).toHaveBeenCalledWith("https://example.com");
    await vi.waitFor(() =>
      expect(tabsStub.openPreview).toHaveBeenCalledWith("/v/.agents/skills/vault-clip/other.md", {
        anchor: null,
      }),
    );
  });

  it.each([
    ["examples", ".examples .md a"],
    ["instructions", ".instructions-md a"],
  ])("a link to a local file in the %s opens nothing", async (_place, selector) => {
    openUrl.mockClear();
    openPath.mockClear();
    tabsStub.openPreview.mockClear();
    examplesText = skillText = "[run](setup.command)\n";
    const { fixture, el } = await detail();
    (el.querySelector("button.instructions-toggle") as HTMLButtonElement).click();
    await settle(fixture);
    invoke.mockImplementation(
      async (command: string, args?: { path?: string }) =>
        command === "is_file" && !!args?.path?.endsWith("setup.command"),
    );
    el.querySelector<HTMLElement>(selector)!.click();
    await vi.waitFor(() =>
      expect(invoke.mock.calls.some(([command]) => command === "is_file")).toBe(true),
    );
    await settle(fixture);
    expect(openPath).not.toHaveBeenCalled();
    expect(openUrl).not.toHaveBeenCalled();
    expect(tabsStub.openPreview).not.toHaveBeenCalled();
  });

  it("shows a message when SKILL.md cannot be read", async () => {
    const { fixture, el } = await detail();
    invoke.mockImplementation(async (command: string) => {
      if (command === "read_text_file") throw new Error("denied");
      return [];
    });
    (el.querySelector("button.instructions-toggle") as HTMLButtonElement).click();
    await settle(fixture);
    expect(el.querySelector("hx-message.instructions-error")).not.toBeNull();
    expect(el.querySelector(".instructions-md")).toBeNull();
  });

  it("shows a message once the skill is removed", async () => {
    const { fixture, el } = await detail();
    list = [];
    await TestBed.inject(SkillsService).refresh();
    await settle(fixture);
    expect(el.querySelector(".gone")).not.toBeNull();
    expect(el.querySelector(".call")).toBeNull();
    (el.querySelector(".gone-close") as HTMLButtonElement).click();
    expect(tabsStub.closeTab).toHaveBeenCalledWith("p1", "t1");
  });

  it("shows an error with a retry, not the gone message, when the list cannot be read", async () => {
    invoke.mockImplementation(async (command: string) => {
      if (command === "skills_list") throw new Error("boom");
      return [];
    });
    const { fixture, el } = await detail();
    expect(el.querySelector(".gone")).toBeNull();
    expect(el.querySelector("hx-message[severity=error]")).not.toBeNull();
    invoke.mockImplementation(async (command: string) => {
      if (command === "skills_list") return structuredClone(list);
      if (command === "read_text_file") return examplesText;
      return [];
    });
    (el.querySelector("button.retry") as HTMLButtonElement).click();
    await settle(fixture);
    expect(el.querySelector(".call")?.textContent).toBe("/vault-clip");
  });

  it("has Run… as the only primary button; the example Run is secondary", async () => {
    const { el } = await detail();
    expect(el.querySelector("button.example-run")?.getAttribute("severity")).toBe("secondary");
    expect(el.querySelector("button.run")?.getAttribute("severity")).not.toBe("secondary");
  });

  it("ranks its buttons by the Helix hierarchy: secondary is filled, close is text", async () => {
    const { fixture, el } = await detail();
    for (const name of ["copy", "open", "example-copy", "example-run"]) {
      const button = el.querySelector(`button.${name}`);
      expect(button?.getAttribute("severity")).toBe("secondary");
      expect(button?.hasAttribute("variant")).toBe(false);
    }
    list = [];
    await TestBed.inject(SkillsService).refresh();
    await settle(fixture);
    expect(el.querySelector("button.gone-close")?.getAttribute("variant")).toBe("text");
  });
});
