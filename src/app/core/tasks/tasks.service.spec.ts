// @vitest-environment jsdom
import "@angular/compiler";
import { signal } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));

import type { IndexStatus, TaskRow } from "../file/backend";
import { IndexService } from "../index/index.service";
import { WorkspaceService } from "../workspace/workspace.service";
import { TasksService } from "./tasks.service";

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
const indexStatus = signal(status("ready"));
const revision = signal(0);

beforeAll(() => {
  TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting());
});

beforeEach(() => {
  vaultRoot.set("/v");
  indexStatus.set(status("ready"));
  revision.set(0);
  invoke.mockReset().mockResolvedValue([row("one")]);
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({
    providers: [
      { provide: WorkspaceService, useValue: { vaultRoot } },
      { provide: IndexService, useValue: { status: indexStatus, revision } },
    ],
  });
});

describe("TasksService", () => {
  it("reads the open tasks of the vault", async () => {
    const service = TestBed.inject(TasksService);
    expect(service.state()).toBe("loading");
    await service.refresh();
    expect(invoke).toHaveBeenCalledWith("tasks", { filter: {} });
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
    expect(invoke).not.toHaveBeenCalled();
  });

  it("reports a failed reading and recovers", async () => {
    const service = TestBed.inject(TasksService);
    invoke.mockRejectedValueOnce(new Error("boom"));
    await service.refresh();
    expect(service.state()).toBe("error");
    await service.refresh();
    expect(service.state()).toBe("ready");
  });

  it("starts the index again on a retry after it failed", async () => {
    const service = TestBed.inject(TasksService);
    indexStatus.set(status("error"));
    invoke.mockRejectedValueOnce(new Error("boom"));
    await service.retry();
    expect(invoke).toHaveBeenCalledWith("index_start", { root: "/v" });
    expect(service.state()).toBe("error");
    expect(service.busy()).toBe(false);
  });

  it("reads again on a retry after a failed reading and is busy meanwhile", async () => {
    const service = TestBed.inject(TasksService);
    invoke.mockRejectedValueOnce(new Error("boom"));
    await service.refresh();
    const retry = service.retry();
    expect(service.busy()).toBe(true);
    await retry;
    expect(invoke).toHaveBeenLastCalledWith("tasks", { filter: {} });
    expect(service.busy()).toBe(false);
    expect(service.state()).toBe("ready");
  });

  it("keeps the newest answer", async () => {
    const service = TestBed.inject(TasksService);
    let first!: (rows: TaskRow[]) => void;
    invoke.mockReturnValueOnce(new Promise<TaskRow[]>((resolve) => (first = resolve)));
    const slow = service.refresh();
    invoke.mockResolvedValueOnce([row("new")]);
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
    indexStatus.set(status("scanning"));
    seen.add(service.key());
    vaultRoot.set("/w");
    seen.add(service.key());
    expect(seen.size).toBe(4);
  });

  it("does not show the tasks of the previous vault", async () => {
    const service = TestBed.inject(TasksService);
    await service.refresh();
    vaultRoot.set("/w");
    expect(service.state()).toBe("loading");
  });
});
