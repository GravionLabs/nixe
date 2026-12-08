// @vitest-environment jsdom
import "@angular/compiler";
import { signal } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { By } from "@angular/platform-browser";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { HxSelect } from "@gravionlabs/helix-ui";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const invoke = vi.hoisted(() => vi.fn());
// The tags are answered apart, so that `invoke` stands for the other commands.
vi.mock("@tauri-apps/api/core", () => ({
  invoke: (command: string, args?: unknown) =>
    command === "tags" ? Promise.resolve([{ tag: "next", count: 1 }]) : invoke(command, args),
}));

import type { IndexStatus, TaskRow } from "../../core/file/backend";
import { NoteEditService } from "../../core/file/note-edit.service";
import { IndexService } from "../../core/index/index.service";
import { TabsService } from "../../core/tabs/tabs.service";
import { TEXT_DEBOUNCE_MS, TasksService } from "../../core/tasks/tasks.service";
import { WorkspaceService } from "../../core/workspace/workspace.service";
import { TasksComponent, groupTasks } from "./tasks.component";

const row = (path: string, line: number, text: string, heading: string | null): TaskRow => ({
  path,
  title: path.replace(/^.*\//, "").replace(/\.md$/, ""),
  line,
  text,
  done: false,
  heading,
  source: `- [ ] ${text}`,
});

const ROWS: TaskRow[] = [
  row("Home.md", 2, "water", null),
  row("Work/Plan.md", 4, "call", "Week"),
  row("Work/Plan.md", 5, "write", "Week"),
  row("Work/Plan.md", 9, "read", "Later"),
];

const status = (state: IndexStatus["state"]): IndexStatus => ({
  state,
  done: 0,
  total: 0,
  notes: 0,
  error: null,
});

const openPreview = vi.fn(async (_path: string, _at: unknown) => undefined);
const openPinned = vi.fn(async (_path: string, _at: unknown) => undefined);
const indexStatus = signal(status("ready"));
const revision = signal(0);
const editText = vi.fn(async (_path: string, _apply: (text: string) => string) => undefined);

beforeAll(() => {
  TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting());
});

beforeEach(() => {
  openPreview.mockClear();
  openPinned.mockClear();
  editText.mockReset().mockResolvedValue(undefined);
  indexStatus.set(status("ready"));
  revision.set(0);
  invoke.mockReset().mockResolvedValue(structuredClone(ROWS));
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({
    providers: [
      {
        provide: WorkspaceService,
        useValue: { vaultRoot: signal("/v"), vaultFiles: signal(["Work/Plan.md"]) },
      },
      { provide: IndexService, useValue: { status: indexStatus, revision } },
      { provide: TabsService, useValue: { openPreview, openPinned } },
      { provide: NoteEditService, useValue: { editText } },
    ],
  });
});

async function create() {
  TestBed.overrideComponent(TasksComponent, { set: { styleUrl: undefined } });
  const fixture = TestBed.createComponent(TasksComponent);
  const settle = async () => {
    fixture.detectChanges();
    await new Promise((resolve) => setTimeout(resolve));
    await fixture.whenStable();
    fixture.detectChanges();
  };
  await settle();
  const el = fixture.nativeElement as HTMLElement;
  const all = (selector: string) =>
    Array.from(el.querySelectorAll(selector), (e) => e.textContent.trim());
  const tasks = () => Array.from(el.querySelectorAll<HTMLButtonElement>("button.task"));
  const boxes = () => Array.from(el.querySelectorAll<HTMLInputElement>(".item input"));
  return { fixture, el, all, tasks, boxes, settle };
}

describe("groupTasks", () => {
  it("groups by note and shows a heading once above its tasks", () => {
    const notes = groupTasks(ROWS);
    expect(notes.map((n) => [n.title, n.folder])).toEqual([
      ["Home", ""],
      ["Plan", "Work"],
    ]);
    expect(notes[1]!.sections.map((s) => [s.heading, s.tasks.map((t) => t.text)])).toEqual([
      ["Week", ["call", "write"]],
      ["Later", ["read"]],
    ]);
  });
});

describe("TasksComponent", () => {
  it("lists the tasks by note with their headings and the number in the header", async () => {
    const { el, all, tasks } = await create();
    expect(all(".name")).toEqual(["Home", "Plan"]);
    expect(all(".folder")).toEqual(["Work"]);
    expect(all(".heading")).toEqual(["Week", "Later"]);
    expect(tasks().map((b) => b.querySelector(".text")!.textContent)).toEqual([
      "water",
      "call",
      "write",
      "read",
    ]);
    expect(el.querySelector("header .count")!.textContent.trim()).toBe("4");
    expect(el.querySelector(".limit")).toBeNull();
  });

  it("opens a task in the preview tab at its line and pins it on a double click", async () => {
    const { tasks } = await create();
    // A button turns Enter into a click.
    expect(tasks()[1]!.tagName).toBe("BUTTON");
    tasks()[1]!.click();
    expect(openPreview).toHaveBeenCalledWith("/v/Work/Plan.md", { line: 4 });
    tasks()[1]!.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    expect(openPinned).toHaveBeenCalledWith("/v/Work/Plan.md", { line: 4 });
  });

  it("reports a note that cannot be opened", async () => {
    const { fixture, tasks, settle } = await create();
    const failed: string[] = [];
    fixture.componentInstance.failed.subscribe((m) => failed.push(m));
    openPreview.mockRejectedValueOnce("gone");
    tasks()[0]!.click();
    await settle();
    expect(failed).toHaveLength(1);
  });

  it("reads the tasks again after the index applied a change", async () => {
    const { tasks, settle } = await create();
    invoke.mockResolvedValue([row("Home.md", 2, "water twice", null)]);
    revision.set(1);
    await settle();
    expect(tasks().map((b) => b.querySelector(".text")!.textContent)).toEqual(["water twice"]);
  });

  it("says that the index is built, that there is no task and that reading failed", async () => {
    indexStatus.set(status("scanning"));
    const { el, settle } = await create();
    expect(el.textContent).toContain("Indexing the vault");
    expect(el.querySelector("header .count")).toBeNull();

    invoke.mockResolvedValue([]);
    indexStatus.set(status("ready"));
    await settle();
    expect(el.textContent).toContain("No open tasks");

    invoke.mockRejectedValue("boom");
    revision.set(1);
    await settle();
    expect(el.textContent).toContain("The tasks could not be read");

    invoke.mockResolvedValue([]);
    el.querySelector<HTMLButtonElement>("button.retry")!.click();
    await settle();
    expect(el.textContent).toContain("No open tasks");
  });

  it("starts a failed index again and blocks Retry meanwhile", async () => {
    indexStatus.set(status("error"));
    const { el, settle } = await create();
    let started!: () => void;
    invoke.mockReturnValueOnce(new Promise<void>((resolve) => (started = resolve)));
    const retry = () => el.querySelector<HTMLButtonElement>("button.retry")!;
    retry().click();
    await settle();
    expect(invoke).toHaveBeenCalledWith("index_start", { root: "/v" });
    expect(retry().getAttribute("aria-busy")).toBe("true");
    retry().click();
    expect(invoke.mock.calls.filter(([command]) => command === "index_start")).toHaveLength(1);
    started();
    await settle();
    expect(retry().getAttribute("aria-busy")).toBeNull();
  });

  it("shows at most 500 tasks and says how many there are", async () => {
    invoke.mockResolvedValue(
      Array.from({ length: 501 }, (_, i) => row("Home.md", i + 1, `task ${i}`, null)),
    );
    const { el, tasks } = await create();
    expect(tasks()).toHaveLength(500);
    expect(el.querySelector(".limit")!.textContent).toContain("Showing 500 of 501 tasks.");
    expect(el.querySelector("header .count")!.textContent.trim()).toBe("501");
  });

  it("gives each task a checkbox with its text as name and writes a click to the note", async () => {
    const { boxes, tasks, settle } = await create();
    // A native checkbox, so Space toggles it.
    expect(boxes().map((b) => [b.type, b.getAttribute("aria-label"), b.checked])).toEqual([
      ["checkbox", "water", false],
      ["checkbox", "call", false],
      ["checkbox", "write", false],
      ["checkbox", "read", false],
    ]);
    let finish!: () => void;
    editText.mockReturnValueOnce(new Promise<undefined>((r) => (finish = () => r(undefined))));
    boxes()[1]!.click();
    await settle();
    expect(editText).toHaveBeenCalledWith("/v/Work/Plan.md", expect.any(Function));
    expect([boxes()[1]!.disabled, tasks()[1]!.disabled, boxes()[2]!.disabled]).toEqual([
      true,
      true,
      false,
    ]);
    expect(openPreview).not.toHaveBeenCalled();
    finish();
    await settle();
    expect([boxes()[1]!.checked, boxes()[1]!.disabled, tasks()[1]!.disabled]).toEqual([
      true,
      false,
      false,
    ]);
  });

  it("puts the box back and says why when the edit fails", async () => {
    const { fixture, el, boxes, settle } = await create();
    const failed: string[] = [];
    fixture.componentInstance.failed.subscribe((m) => failed.push(m));
    editText.mockRejectedValueOnce(new Error("The file of the note was not found."));
    boxes()[0]!.click();
    await settle();
    expect([boxes()[0]!.checked, boxes()[0]!.disabled]).toEqual([false, false]);
    expect(failed).toEqual(["The file of the note was not found."]);
    expect(el.querySelector("header .count")!.textContent.trim()).toBe("4");
  });

  it("lists the done tasks too, checked, while the switch is on", async () => {
    const { el, boxes, settle } = await create();
    const showDone = el.querySelector<HTMLInputElement>(".show-done input")!;
    expect(showDone.checked).toBe(false);
    invoke.mockResolvedValue([
      row("Home.md", 2, "water", null),
      { ...row("Home.md", 3, "bread", null), done: true, source: "- [x] bread" },
    ]);
    showDone.click();
    await settle();
    expect(TestBed.inject(TasksService).showDone()).toBe(true);
    expect(invoke).toHaveBeenLastCalledWith("tasks", { filter: { done: true } });
    expect(boxes().map((b) => b.checked)).toEqual([false, true]);
    expect(el.querySelector("header .count")!.textContent.trim()).toBe("1");
    boxes()[1]!.click();
    await settle();
    const apply = editText.mock.calls[0]![1];
    expect(apply("# H\n- [ ] water\n- [x] bread\n")).toBe("# H\n- [ ] water\n- [ ] bread\n");
  });

  it("narrows the list as you type and with the folder and tag choices", async () => {
    const { fixture, el, tasks, settle } = await create();
    const input = el.querySelector<HTMLInputElement>("input.text-filter")!;
    expect(input.getAttribute("aria-label")).toBe("Filter tasks by text");
    invoke.mockResolvedValue([ROWS[1]]);
    input.value = "cal";
    input.dispatchEvent(new Event("input"));
    await new Promise((resolve) => setTimeout(resolve, TEXT_DEBOUNCE_MS));
    await settle();
    expect(invoke).toHaveBeenLastCalledWith("tasks", { filter: { text: "cal" } });
    expect(tasks()).toHaveLength(1);
    expect(el.querySelector("header .count")!.textContent.trim()).toBe("1");

    const selects = fixture.debugElement.queryAll(By.directive(HxSelect));
    const [folder, tag] = selects.map((s) => s.componentInstance as HxSelect<string>);
    expect(folder!.options()).toEqual([
      { value: "", label: "All" },
      { value: "Work", label: "Work" },
    ]);
    expect(tag!.options()).toEqual([
      { value: "", label: "All" },
      { value: "next", label: "#next" },
    ]);
    folder!.value.set("Work");
    tag!.value.set("next");
    await settle();
    expect(invoke).toHaveBeenLastCalledWith("tasks", {
      filter: { text: "cal", path: "Work/", tags: ["next"] },
    });
  });

  it("names the folder and tag choices with their visible labels", async () => {
    const { el } = await create();
    for (const [selector, name] of [
      [".folder-filter", "Folder"],
      [".tag-filter", "Tag"],
    ]) {
      const label = el.querySelector<HTMLLabelElement>(`${selector} label`)!;
      expect(label.textContent.trim()).toBe(name);
      expect(el.querySelector(`${selector} [role="combobox"]`)!.id).toBe(label.htmlFor);
    }
  });

  it("says that nothing matches and clears the filters", async () => {
    const { el, tasks, settle } = await create();
    invoke.mockResolvedValue([]);
    TestBed.inject(TasksService).folder.set("Work");
    await settle();
    expect(el.textContent).toContain("No tasks match the filters.");
    invoke.mockResolvedValue(structuredClone(ROWS));
    el.querySelector<HTMLButtonElement>("button.clear")!.click();
    await settle();
    expect(invoke).toHaveBeenLastCalledWith("tasks", { filter: {} });
    expect(tasks()).toHaveLength(4);
    expect(el.querySelector(".no-match")).toBeNull();
  });

  it("keeps the filters when the view is shown again", async () => {
    const first = await create();
    TestBed.inject(TasksService).setText("call");
    first.fixture.destroy();
    const again = TestBed.createComponent(TasksComponent);
    again.detectChanges();
    await again.whenStable();
    const el = again.nativeElement as HTMLElement;
    expect(el.querySelector<HTMLInputElement>("input.text-filter")!.value).toBe("call");
  });
});
