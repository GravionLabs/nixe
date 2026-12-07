// @vitest-environment jsdom
import "@angular/compiler";
import { signal } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));

import type { IndexStatus, TaskRow } from "../../core/file/backend";
import { IndexService } from "../../core/index/index.service";
import { TabsService } from "../../core/tabs/tabs.service";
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

beforeAll(() => {
  TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting());
});

beforeEach(() => {
  openPreview.mockClear();
  openPinned.mockClear();
  indexStatus.set(status("ready"));
  revision.set(0);
  invoke.mockReset().mockResolvedValue(structuredClone(ROWS));
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({
    providers: [
      { provide: WorkspaceService, useValue: { vaultRoot: signal("/v") } },
      { provide: IndexService, useValue: { status: indexStatus, revision } },
      { provide: TabsService, useValue: { openPreview, openPinned } },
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
  return { fixture, el, all, tasks, settle };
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
});
