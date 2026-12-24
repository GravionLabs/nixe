// @vitest-environment jsdom
import "@angular/compiler";
import { signal } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { beforeAll, describe, expect, it, vi } from "vitest";

import { otherReason, script } from "../../core/scripts/scripts.testing";
import { ScriptTriggersService } from "../../core/scripts/script-triggers.service";
import { ScriptsService } from "../../core/scripts/scripts.service";
import { ScriptNameDialogComponent } from "./script-name-dialog.component";
import { ScriptInputsDialogComponent } from "./script-inputs-dialog.component";
import { ScriptOfferedDialogComponent } from "./script-offered-dialog.component";
import { ScriptTrustDialogComponent } from "./script-trust-dialog.component";

beforeAll(() => {
  TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting());
});

function provide(requests: object): void {
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({
    providers: [{ provide: ScriptsService, useValue: requests }],
  });
}

/** The dialog is rendered into the body. */
const text = () => document.body.textContent ?? "";
const click = (selector: string) => document.querySelector<HTMLElement>(selector)!.click();

describe("ScriptTrustDialogComponent", () => {
  const shown = script({
    trust: "untrusted",
    tools: ["Read", "Bash(git status)", "WebFetch"],
    grantTools: ["Bash(git status)", "WebFetch"],
    frontmatter: "name: summarize\ntools: [Read]\n",
    prompt: "Summarize {file}.",
  });

  async function open(over = {}) {
    document.body.innerHTML = "";
    const answer = vi.fn();
    provide({ trustRequest: signal({ script: { ...shown, ...over }, answer }) });
    TestBed.overrideComponent(ScriptTrustDialogComponent, { set: { styleUrl: undefined } });
    const fixture = TestBed.createComponent(ScriptTrustDialogComponent);
    fixture.autoDetectChanges();
    await fixture.whenStable();
    return { fixture, answer };
  }

  const switches = () =>
    Array.from(document.querySelectorAll<HTMLInputElement>(".grant input[type=checkbox]"));

  it("shows the frontmatter, the prompt, the tools and what a run may do", async () => {
    await open();
    expect(text()).toContain("name: summarize");
    expect(text()).toContain("Summarize {file}.");
    expect(text()).toContain("Read");
    expect(text()).toContain("writes directly into your vault");
    expect(text()).toContain("are not limited to the vault");
    expect(text()).not.toContain("changed since you trusted it");
  });

  it("states the folder trigger of a script that has one, and trusts it with it", async () => {
    const { answer } = await open({ watch: ["Inbox", "Clips/*.md"] });
    const statement = document.querySelector(".trigger")!.textContent!.replace(/\s+/g, " ");
    expect(statement).toContain(
      "runs without a user action when files arrive in Inbox, Clips/*.md",
    );
    expect(statement).toContain("only Read, Grep, Glob, Edit and Write");
    expect(statement).toContain("grants do not apply");
    expect(statement).toContain("review branch");
    click("button.confirm");
    expect(answer).toHaveBeenCalledWith({ grants: [], trigger: true });
  });

  it("states no folder trigger without a watch entry", async () => {
    const { answer } = await open({ triggers: [{ schedule: "0 8 * * 1" }] });
    expect(document.querySelector(".trigger")).toBeNull();
    click("button.confirm");
    expect(answer).toHaveBeenCalledWith({ grants: [], trigger: false });
  });

  it("has one switch per tool that needs a grant, off by default", async () => {
    const { answer } = await open();
    expect(switches().map((s) => s.checked)).toEqual([false, false]);
    click("button.confirm");
    expect(answer).toHaveBeenCalledWith({ grants: [], trigger: false });
  });

  it("labels each switch with its tool through a Helix field", async () => {
    await open();
    expect(switches().map((s) => s.labels?.[0]?.textContent?.trim())).toEqual([
      "Bash(git status)",
      "WebFetch",
    ]);
    expect(switches().every((s) => s.closest("hx-field") !== null)).toBe(true);
  });

  it("answers with the granted tools", async () => {
    const { answer } = await open();
    switches()[1]!.click();
    click("button.confirm");
    expect(answer).toHaveBeenCalledWith({ grants: ["WebFetch"], trigger: false });
  });

  it("says that a changed script lost its grants", async () => {
    await open({ trust: "changed" });
    expect(text()).toContain("changed since you trusted it");
  });

  it("answers nothing on Cancel", async () => {
    const { answer } = await open();
    click("button.cancel");
    expect(answer).toHaveBeenCalledWith(null);
  });
});

describe("ScriptInputsDialogComponent", () => {
  async function open() {
    document.body.innerHTML = "";
    const answer = vi.fn();
    const asked = script({
      inputs: [
        { name: "language", description: "Language", default: "en", required: false },
        { name: "topic", description: null, default: null, required: true },
      ],
    });
    provide({ inputsRequest: signal({ script: asked, answer }) });
    TestBed.overrideComponent(ScriptInputsDialogComponent, { set: { styleUrl: undefined } });
    const fixture = TestBed.createComponent(ScriptInputsDialogComponent);
    fixture.autoDetectChanges();
    await fixture.whenStable();
    return { fixture, answer };
  }

  const input = (name: string) => document.querySelector<HTMLInputElement>(`input[name=${name}]`)!;
  const submit = () =>
    document.querySelector("form")!.dispatchEvent(new Event("submit", { cancelable: true }));

  it("fills the defaults and needs the required inputs", async () => {
    const { fixture, answer } = await open();
    expect(input("language").value).toBe("en");
    submit();
    await fixture.whenStable();
    expect(answer).not.toHaveBeenCalled();
    expect(text()).toContain("Fill in: topic");

    input("topic").value = "tests";
    input("topic").dispatchEvent(new Event("input"));
    submit();
    expect(answer).toHaveBeenCalledWith({ language: "en", topic: "tests" });
  });

  it("answers nothing on Cancel", async () => {
    const { answer } = await open();
    click("button.cancel");
    expect(answer).toHaveBeenCalledWith(null);
  });
});

describe("ScriptOfferedDialogComponent", () => {
  const files = [
    {
      script: ".agents/scripts/triage.md",
      file: "Inbox/a.md",
      reason: otherReason("the run failed: boom"),
    },
    {
      script: ".agents/scripts/triage.md",
      file: "Inbox/b.md",
      reason: otherReason("it arrived late"),
    },
  ];

  async function open(offered = files) {
    document.body.innerHTML = "";
    const triggers = {
      offered: signal(offered),
      error: signal<string | null>(null),
      starting: signal(false),
      nameOf: () => "triage",
      run: vi.fn(),
      dismiss: vi.fn(),
      close: vi.fn(),
    };
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [{ provide: ScriptTriggersService, useValue: triggers }],
    });
    TestBed.overrideComponent(ScriptOfferedDialogComponent, { set: { styleUrl: undefined } });
    const fixture = TestBed.createComponent(ScriptOfferedDialogComponent);
    fixture.autoDetectChanges();
    await fixture.whenStable();
    return { fixture, triggers };
  }

  const boxes = () =>
    Array.from(document.querySelectorAll<HTMLInputElement>(".file input[type=checkbox]"));
  const button = (css: string) => document.querySelector<HTMLButtonElement>(`button.${css}`)!;

  it("lists script, file and reason, with nothing chosen", async () => {
    await open();
    expect(boxes().map((b) => b.checked)).toEqual([false, false]);
    expect(boxes().map((b) => b.labels?.[0]?.textContent?.trim())).toEqual([
      "Inbox/a.md",
      "Inbox/b.md",
    ]);
    expect(text()).toContain("triage");
    expect(text()).toContain("the run failed: boom");
    expect(button("confirm").disabled).toBe(true);
    expect(button("dismiss").disabled).toBe(true);
  });

  it("runs the chosen files only", async () => {
    const { fixture, triggers } = await open();
    boxes()[1]!.click();
    await fixture.whenStable();
    button("confirm").click();
    expect(triggers.run).toHaveBeenCalledWith([files[1]]);
  });

  it("dismisses the chosen files", async () => {
    const { fixture, triggers } = await open();
    boxes()[0]!.click();
    await fixture.whenStable();
    button("dismiss").click();
    expect(triggers.dismiss).toHaveBeenCalledWith([files[0]]);
    expect(triggers.run).not.toHaveBeenCalled();
  });

  it("says when no file waits", async () => {
    await open([]);
    expect(text()).toContain("No files are waiting.");
  });
});

describe("ScriptNameDialogComponent templates", () => {
  async function open() {
    document.body.innerHTML = "";
    const create = vi.fn().mockResolvedValue(null);
    provide({ create, nameRequest: signal(true) });
    TestBed.overrideComponent(ScriptNameDialogComponent, { set: { styleUrl: undefined } });
    const fixture = TestBed.createComponent(ScriptNameDialogComponent);
    fixture.autoDetectChanges();
    await fixture.whenStable();
    const radios = () =>
      Array.from(document.querySelectorAll<HTMLInputElement>("input[type=radio][name=template]"));
    const choose = async (label: string) => {
      radios()
        .find((r) => r.labels?.[0]?.textContent?.trim() === label)!
        .click();
      await fixture.whenStable();
    };
    const submit = () =>
      document.querySelector("form")!.dispatchEvent(new Event("submit", { cancelable: true }));
    const name = () => document.querySelector<HTMLInputElement>("input[name=name]")!;
    return { create, choose, submit, name, radios };
  }

  it("offers a template and starts with Empty", async () => {
    const { create, submit, name, radios } = await open();
    expect(text()).toContain("Template");
    expect(radios().every((r) => r.closest("hx-field[group]") !== null)).toBe(true);
    expect(document.querySelector("fieldset")).toBeNull();
    expect(radios().map((r) => [r.labels?.[0]?.textContent?.trim(), r.checked])).toEqual([
      ["Empty", true],
      ["Mind map of a topic", false],
    ]);
    expect(name().value).toBe("");
    name().value = "translate";
    name().dispatchEvent(new Event("input"));
    submit();
    expect(create).toHaveBeenCalledWith("translate", "empty");
  });

  it("fills in the name mind-map with the mind map template", async () => {
    const { create, choose, submit, name } = await open();
    await choose("Mind map of a topic");
    expect(name().value).toBe("mind-map");
    submit();
    expect(create).toHaveBeenCalledWith("mind-map", "mind-map");
  });
});
