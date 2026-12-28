// @vitest-environment jsdom
import "@angular/compiler";
import { signal } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { backend } from "../file/backend";
import type { IndexStatus, TaskRow } from "../file/backend";
import { NoteEditService } from "../file/note-edit.service";
import { IndexService } from "../index/index.service";
import { WorkspaceService } from "../workspace/workspace.service";
import { TabsService } from "../tabs/tabs.service";
import { TasksService } from "./tasks.service";
import { fakeBackend } from "../../../testing/fake-backend";
import type { FakeBackend } from "../../../testing/fake-backend";

const row = (text: string): TaskRow => ({
  path: "A.md",
  title: "A",
  line: 1,
  text,
  done: false,
  heading: null,
  source: `- [ ] ${text}`,
});

const status = (state: IndexStatus["state"]): IndexStatus => ({
  state,
  done: 0,
  total: 0,
  notes: 0,
  error: null,
});

const vaultRoot = signal<string | null>("/v");
const vaultFiles = signal<string[]>([]);
const indexStatus = signal(status("ready"));
const revision = signal(0);
let note = "";
let fake: FakeBackend;
const editText = vi.fn(async (_path: string, apply: (text: string) => string) => {
  note = apply(note);
});

beforeAll(() => {
  TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting());
});

beforeEach(() => {
  vaultRoot.set("/v");
  vaultFiles.set([]);
  indexStatus.set(status("ready"));
  revision.set(0);
  note = "- [ ] one\n";
  editText.mockClear();
  fake = fakeBackend({
    tasks: async () => [row("one")],
    indexStart: async () => undefined,
  });
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({
    providers: [
      { provide: WorkspaceService, useValue: { vaultRoot, vaultFiles } },
      { provide: IndexService, useValue: { status: indexStatus, revision } },
      { provide: NoteEditService, useValue: { editText } },
    ],
  });
});

describe("TasksService", () => {
  it("reads the open tasks of the vault", async () => {
    const service = TestBed.inject(TasksService);
    expect(service.state()).toBe("loading");
    await service.refresh();
    expect(backend.tasks).toHaveBeenCalledWith({});
    expect(service.state()).toBe("ready");
    expect(service.rows().map((r) => r.text)).toEqual(["one"]);
  });

  it("asks nothing while the index is built and says when it failed", async () => {
    const service = TestBed.inject(TasksService);
    indexStatus.set(status("scanning"));
    await service.refresh();
    expect(service.state()).toBe("loading");
    indexStatus.set(status("error"));
    await service.refresh();
    expect(service.state()).toBe("error");
    expect(backend.tasks).not.toHaveBeenCalled();
    expect(backend.indexStart).not.toHaveBeenCalled();
  });

  it("reports a failed reading and recovers", async () => {
    const service = TestBed.inject(TasksService);
    vi.mocked(backend.tasks).mockRejectedValueOnce(new Error("boom"));
    await service.refresh();
    expect(service.state()).toBe("error");
    await service.refresh();
    expect(service.state()).toBe("ready");
  });

  it("starts the index again on a retry after it failed", async () => {
    const service = TestBed.inject(TasksService);
    indexStatus.set(status("error"));
    vi.mocked(backend.indexStart).mockRejectedValueOnce(new Error("boom"));
    await service.retry();
    expect(backend.indexStart).toHaveBeenCalledWith("/v");
    expect(service.state()).toBe("error");
    expect(service.busy()).toBe(false);
  });

  it("reads again on a retry after a failed reading and is busy meanwhile", async () => {
    const service = TestBed.inject(TasksService);
    vi.mocked(backend.tasks).mockRejectedValueOnce(new Error("boom"));
    await service.refresh();
    const retry = service.retry();
    expect(service.busy()).toBe(true);
    await retry;
    expect(backend.tasks).toHaveBeenLastCalledWith({});
    expect(service.busy()).toBe(false);
    expect(service.state()).toBe("ready");
  });

  it("keeps the newest answer", async () => {
    const service = TestBed.inject(TasksService);
    let first!: (rows: TaskRow[]) => void;
    vi.mocked(backend.tasks).mockReturnValueOnce(
      new Promise<TaskRow[]>((resolve) => (first = resolve)),
    );
    const slow = service.refresh();
    vi.mocked(backend.tasks).mockResolvedValueOnce([row("new")]);
    await service.refresh();
    first([row("old")]);
    await slow;
    expect(service.rows().map((r) => r.text)).toEqual(["new"]);
  });

  it("changes its key with the vault, the index status and its revision", () => {
    const service = TestBed.inject(TasksService);
    const seen = new Set([service.key()]);
    revision.set(1);
    seen.add(service.key());
    service.showDone.set(true);
    seen.add(service.key());
    indexStatus.set(status("scanning"));
    seen.add(service.key());
    vaultRoot.set("/w");
    seen.add(service.key());
    expect(seen.size).toBe(5);
  });

  it("does not show the tasks of the previous vault", async () => {
    const service = TestBed.inject(TasksService);
    await service.refresh();
    vaultRoot.set("/w");
    expect(service.state()).toBe("loading");
  });

  it("asks for the done tasks too when they are shown", async () => {
    const service = TestBed.inject(TasksService);
    expect(service.showDone()).toBe(false);
    service.showDone.set(true);
    await service.refresh();
    expect(backend.tasks).toHaveBeenCalledWith({ done: true });
  });

  it("checks a task off in its note, is pending meanwhile and opens it again", async () => {
    const service = TestBed.inject(TasksService);
    await service.refresh();
    const edit = service.setDone(service.rows()[0]!, true);
    expect([...service.pending()]).toEqual(["A.md:1"]);
    await edit;
    expect(editText).toHaveBeenCalledWith("/v/A.md", expect.any(Function));
    expect(note).toBe("- [x] one\n");
    expect(service.pending().size).toBe(0);
    expect(service.rows()[0]).toMatchObject({ done: true, source: "- [x] one" });
    await service.setDone(service.rows()[0]!, false);
    expect(note).toBe("- [ ] one\n");
  });

  it("keeps the row and is no longer pending when the edit fails", async () => {
    const service = TestBed.inject(TasksService);
    await service.refresh();
    note = "something else\n";
    await expect(service.setDone(service.rows()[0]!, true)).rejects.toThrow("not found");
    expect(note).toBe("something else\n");
    expect(service.rows()[0]!.done).toBe(false);
    expect(service.pending().size).toBe(0);
  });

  it("writes two quick clicks on tasks of one note, both and in order", async () => {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        { provide: WorkspaceService, useValue: { vaultRoot } },
        { provide: IndexService, useValue: { status: indexStatus, revision } },
        { provide: TabsService, useValue: { tabsOf: () => [] } },
      ],
    });
    const files = fake.useFiles({ "/v/A.md": "- [ ] one\r\n- [ ] two\r\n" });
    const service = TestBed.inject(TasksService);
    await Promise.all([
      service.setDone(row("one"), true),
      service.setDone({ ...row("two"), line: 2 }, true),
    ]);
    expect(files.get("/v/A.md")).toBe("- [x] one\r\n- [x] two\r\n");
  });

  it("asks the core for the combined filters, the text after 150 ms without a key", async () => {
    vi.useFakeTimers();
    try {
      const service = TestBed.inject(TasksService);
      service.folder.set("Work");
      service.tag.set("next");
      service.showDone.set(true);
      const before = service.key();
      service.setText("Ca");
      vi.advanceTimersByTime(149);
      service.setText("Call");
      vi.advanceTimersByTime(149);
      expect(service.key()).toBe(before);
      vi.advanceTimersByTime(1);
      expect(service.key()).not.toBe(before);
      await service.refresh();
      expect(backend.tasks).toHaveBeenLastCalledWith({
        text: "Call",
        path: "Work/",
        tags: ["next"],
        done: true,
      });
      expect(service.filtered()).toBe(true);
      service.clearFilters();
      await service.refresh();
      expect(backend.tasks).toHaveBeenLastCalledWith({ done: true });
      expect(service.filtered()).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it("clears the filters when another vault opens, also a text that still waits", async () => {
    vi.useFakeTimers();
    try {
      const service = TestBed.inject(TasksService);
      service.folder.set("Work");
      service.tag.set("next");
      service.setText("call");
      vaultRoot.set("/w");
      vaultRoot.set("/v");
      vi.advanceTimersByTime(150);
      expect([service.text(), service.folder(), service.tag()]).toEqual(["", "", ""]);
      await service.refresh();
      expect(backend.tasks).toHaveBeenLastCalledWith({});
    } finally {
      vi.useRealTimers();
    }
  });

  it("offers every folder of the vault, also those that only hold folders", () => {
    vaultFiles.set(["Home.md", "Work/Sub/Deep/a.md", "Work/b.md", "Area/c.png"]);
    expect(TestBed.inject(TasksService).folders()).toEqual([
      "Area",
      "Work",
      "Work/Sub",
      "Work/Sub/Deep",
    ]);
  });

  it("offers the tags of the index by name, and none while it is built", async () => {
    const service = TestBed.inject(TasksService);
    fake.answer({
      tags: async () => [
        { tag: "work", count: 3 },
        { tag: "home", count: 1 },
      ],
    });
    await service.loadTags();
    expect(backend.tags).toHaveBeenCalledWith();
    expect(service.tags()).toEqual(["home", "work"]);
    indexStatus.set(status("scanning"));
    await service.loadTags();
    expect(service.tags()).toEqual([]);
  });
});
