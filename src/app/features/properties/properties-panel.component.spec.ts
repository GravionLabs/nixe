// @vitest-environment jsdom
import "@angular/compiler";
import { signal } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(async () => []) }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn() }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn() }));

import { EditorService } from "../../core/editor/editor.service";
import { DocumentService } from "../../core/file/document.service";
import type { ScriptInfo } from "../../core/file/backend";
import { OutlineService } from "../../core/outline/outline.service";
import { script } from "../../core/scripts/scripts.testing";
import { ScriptsService } from "../../core/scripts/scripts.service";
import { WorkspaceService } from "../../core/workspace/workspace.service";
import { PropertiesComponent } from "./properties.component";
import { ScriptPropertiesComponent } from "./script-properties.component";
import { PropertiesPanelComponent } from "./properties-panel.component";

const NOTE = "---\ntitle: Hi\n---\nBody\n";

function render(opts: {
  editing: boolean;
  applyText?: (t: string) => void;
  note?: string;
  path?: string;
  scripts?: ScriptInfo[];
  supported?: boolean;
}) {
  const content = signal(opts.note ?? NOTE);
  const scripts = signal(opts.scripts ?? []);
  const write = vi.fn(async (_path: string, next: string) => content.set(next));
  // The content signal stands for the disk: the checked write refuses any other text.
  const writeOver = vi.fn(async (path: string, read: string, next: string) => {
    if (content() !== read) throw new Error("changed on disk");
    await write(path, next);
  });
  const editorText = signal<string | null>(null);
  const editing = signal(opts.editing);
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({
    providers: [
      {
        provide: DocumentService,
        useValue: { path: signal(opts.path ?? "/v/n.md"), content, write, writeOver },
      },
      { provide: ScriptsService, useValue: { supported: opts.supported ?? true, scripts } },
      { provide: WorkspaceService, useValue: { vaultRoot: signal("/v") } },
      { provide: OutlineService, useValue: { editorText } },
      {
        provide: EditorService,
        useValue: { editing, handle: opts.applyText ? { applyText: opts.applyText } : null },
      },
    ],
  });
  TestBed.overrideComponent(ScriptPropertiesComponent, { set: { styleUrl: undefined } });
  TestBed.overrideComponent(PropertiesComponent, { set: { styleUrl: undefined, styles: [] } });
  TestBed.overrideComponent(PropertiesPanelComponent, { set: { styleUrl: undefined, styles: [] } });
  const fixture = TestBed.createComponent(PropertiesPanelComponent);
  const errors: string[] = [];
  fixture.componentInstance.failed.subscribe((e) => errors.push(e));
  fixture.detectChanges();
  const el = fixture.nativeElement as HTMLElement;
  const title = () => el.querySelector<HTMLInputElement>('input[aria-label="title"]');
  const change = async (value: string) => {
    const input = title()!;
    input.value = value;
    input.dispatchEvent(new Event("change"));
    await fixture.whenStable();
    await new Promise((r) => setTimeout(r));
    fixture.detectChanges();
  };
  return { fixture, el, write, writeOver, content, scripts, editorText, change, title, errors };
}

describe("PropertiesPanelComponent", () => {
  beforeAll(() => {
    window.matchMedia = vi.fn().mockReturnValue({ matches: false, addEventListener: vi.fn() });
    TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting());
  });

  it("writes a change into the file while the note is not edited", async () => {
    const { writeOver, change, title } = render({ editing: false });
    await change("Bye");
    expect(writeOver).toHaveBeenCalledWith("/v/n.md", NOTE, NOTE.replace("Hi", "Bye"));
    expect(title()!.value).toBe("Bye");
  });

  it("hands a change to the editor, as one undoable edit, while the note is edited", async () => {
    const applyText = vi.fn();
    const { write, change } = render({ editing: true, applyText });
    await change("Bye");
    expect(applyText).toHaveBeenCalledWith(NOTE.replace("Hi", "Bye"));
    expect(write).not.toHaveBeenCalled();
  });

  it("follows the unsaved text of the editor", () => {
    const { fixture, editorText, title } = render({ editing: true, applyText: vi.fn() });
    expect(title()!.value).toBe("Hi");
    editorText.set("---\ntitle: Typed\n---\n");
    fixture.detectChanges();
    expect(title()!.value).toBe("Typed");
  });

  it("writes nothing over a note that changed since the panel showed it", async () => {
    const { content, change, errors } = render({ editing: false });
    const synced = NOTE.replace("Body", "Synced");
    // No change detection in between: the panel still shows the old text.
    content.set(synced);
    await change("Bye");
    expect(content()).toBe(synced);
    expect(errors).toEqual(["changed on disk"]);
  });

  it("reports a failed write", async () => {
    const { write, change, errors } = render({ editing: false });
    write.mockRejectedValueOnce(new Error("disk full"));
    await change("Bye");
    expect(errors).toEqual(["disk full"]);
  });
});

describe("PropertiesPanelComponent on an agent script", () => {
  // The open list of a select scrolls to the chosen option; jsdom cannot.
  beforeAll(() => void (Element.prototype.scrollIntoView ??= () => undefined));

  const path = "/v/.agents/scripts/summarize.md";
  const note = `---
name: summarize
tools: [Read]
output: { target: show }
---
Summarize {file}.
`;

  const open = async (over: Partial<Parameters<typeof render>[0]> = {}) => {
    const view = render({ editing: false, note, path, scripts: [script()], ...over });
    const field = (key: string) => view.el.querySelector<HTMLElement>(`[data-key="${key}"]`)!;
    /** The field of a typed key by its visible label, a generic one by its aria-label. */
    const input = (label: string) =>
      (view.el.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`) ??
        [...view.el.querySelectorAll("label")].find((l) => l.textContent?.trim() === label)
          ?.control) as HTMLInputElement;
    const error = (key: string) => field(key).querySelector(".hx-field-error-shown");
    const settle = async () => {
      await view.fixture.whenStable();
      await new Promise((r) => setTimeout(r));
      view.fixture.detectChanges();
    };
    const commit = async (label: string, value: string) => {
      input(label).value = value;
      input(label).dispatchEvent(new Event("change"));
      await settle();
    };
    const choose = async (select: string, option: string) => {
      field(select).querySelector<HTMLButtonElement>('[role="combobox"]')!.click();
      await settle();
      [...document.querySelectorAll<HTMLElement>('[role="option"]')]
        .find((o) => o.textContent?.trim() === option)!
        .click();
      await settle();
    };
    // The typed fields load deferred.
    await settle();
    return { ...view, field, input, error, commit, choose, settle };
  };

  it("shows a typed field for each known key and generic ones for the others", async () => {
    const { el, field, input } = await open();
    for (const key of ["harness", "model", "output", "tools", "inputs", "triggers"])
      expect(field(key), key).not.toBeNull();
    expect(field("harness").querySelector('[role="combobox"]')?.textContent).toContain("claude");
    expect(field("output").querySelector('[role="combobox"]')?.textContent).toContain("show");
    expect(field("tools").querySelector(".item-text")?.textContent).toBe("Read");
    expect(input("Output path")).toBeUndefined();
    // Only `name` is left for the generic list.
    expect([...el.querySelectorAll(".prop .prop-key input")]).toHaveLength(1);
    expect(input("name").value).toBe("summarize");
    expect(el.querySelector(".prop-move")).toBeNull();
  });

  it("writes the harness, the output with its path and the tools", async () => {
    const { content, commit, choose } = await open();
    await choose("harness", "copilot");
    expect(content()).toContain("harness: copilot");
    await choose("output", "file");
    await commit("Output path", "Summary.md");
    expect(content()).toContain("output:\n  target: file\n  path: Summary.md\n");
    await commit("Tools", "Bash(git log:*)");
    expect(content()).toContain("tools: [Read, Bash(git log:*)]");
    expect(content()).toContain("Summarize {file}.");
  });

  it("writes the model, the inputs and the triggers, and removes them again", async () => {
    const { content, commit, el, settle } = await open();
    const remove = async (label: string) => {
      el.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!.click();
      await settle();
    };
    await commit("Model", "opus");
    expect(content()).toContain("model: opus");
    await commit("Model", "");
    expect(content()).not.toContain("model:");
    await commit("Inputs", "length");
    expect(content()).toContain("inputs:\n  length: {}\n");
    await remove("Remove length from inputs");
    expect(content()).not.toContain("inputs:");
    await commit("Triggers", "Inbox");
    expect(content()).toContain("triggers:\n  - watch: Inbox\n");
    await remove("Remove watch: Inbox from triggers");
    expect(content()).not.toContain("triggers:");
    await remove("Remove Read from tools");
    expect(content()).toContain("tools: []");
  });

  it("shows a validation problem at its field, any other above the panel", async () => {
    const issues = [
      { key: "output.path", reason: "required for the targets file and append" },
      { key: "name", reason: "not valid" },
      { key: "body", reason: "empty" },
    ];
    const { el, error, input } = await open({ scripts: [script({ valid: false, issues })] });
    expect(error("output")?.textContent).toContain("output.path: required");
    expect(error("tools")).toBeNull();
    expect(input("Tools").hasAttribute("aria-invalid")).toBe(false);
    expect(el.querySelector(".prop-error")?.textContent).toContain("name: not valid");
    const above = [...el.querySelectorAll(".script-problem")].map((e) => e.textContent?.trim());
    expect(above).toEqual(["body: empty"]);
  });

  it("wires each typed field to a visible label and its error to the control", async () => {
    const issues = [{ key: "model", reason: "must not be empty" }];
    const { field, input, error } = await open({ scripts: [script({ valid: false, issues })] });
    for (const key of ["harness", "output"]) {
      const label = field(key).querySelector("label")!;
      expect(label.control, key).toBe(field(key).querySelector('[role="combobox"]'));
    }
    for (const label of ["Model", "Tools", "Inputs", "Triggers"])
      expect(input(label), label).toBeInstanceOf(HTMLInputElement);
    expect(input("Model").getAttribute("aria-invalid")).toBe("true");
    expect(input("Model").getAttribute("aria-describedby")).toBe(error("model")!.id);
  });

  it("follows the list read again after a save", async () => {
    const { error, scripts, settle } = await open();
    expect(error("tools")).toBeNull();
    scripts.set([script({ issues: [{ key: "tools", reason: "must be an array" }] })]);
    await settle();
    expect(error("tools")?.textContent).toContain("must be an array");
  });

  it("shows every problem above when the frontmatter cannot be read", async () => {
    const issues = [{ key: "tools", reason: "broken" }];
    const { el } = await open({ note: "---\n[\n---\n", scripts: [script({ issues })] });
    expect(el.querySelector(".script-problem")?.textContent).toContain("tools: broken");
  });

  it("is a note like every other one outside the scripts folder and on iOS", async () => {
    for (const over of [{ path: "/v/n.md" }, { supported: false }]) {
      const { el } = await open(over);
      expect(el.querySelector("app-script-properties")).toBeNull();
    }
  });
});
