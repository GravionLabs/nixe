// @vitest-environment jsdom
import "@angular/compiler";
import { signal } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn() }));

import type { VaultGraph } from "../file/backend";
import { IndexService } from "../index/index.service";
import { WorkspaceService } from "../workspace/workspace.service";
import { WorkspacesService } from "../workspace/workspaces.service";
import { noteGraph } from "./graph-model";
import { DEFAULT_CHOICE, GraphService, type GraphChoice } from "./graph.service";
import { LocalNoteService } from "./local-note.service";

/** `count` notes; only the first two link to each other, the rest are orphans. */
const vault = (count: number): VaultGraph => ({
  roots: [{ path: "/v", name: "v" }],
  nodes: Array.from({ length: count }, (_, i) => ({
    root: 0,
    path: `n${i}.md`,
    title: `n${i}`,
    kind: "note" as const,
    tags: [],
  })),
  edges: [[0, 1]],
});

describe("GraphService.filterOf", () => {
  let service: GraphService;

  beforeAll(() => {
    TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting());
  });

  beforeEach(() => {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        {
          provide: IndexService,
          useValue: { status: signal({ state: "ready" }), revision: signal(0) },
        },
        { provide: WorkspaceService, useValue: {} },
        { provide: WorkspacesService, useValue: {} },
        { provide: LocalNoteService, useValue: { path: signal(null) } },
      ],
    });
    service = TestBed.inject(GraphService);
  });

  const withNotes = (count: number) => service.graph.set(noteGraph(vault(count)));

  it("starts with orphans on at 500 notes and off above them", () => {
    withNotes(500);
    expect(service.filterOf(DEFAULT_CHOICE).orphans).toBe(true);
    withNotes(501);
    expect(service.filterOf(DEFAULT_CHOICE).orphans).toBe(false);
  });

  it("keeps a switch by hand when the count crosses the limit", () => {
    withNotes(501);
    const choice: GraphChoice = {
      ...DEFAULT_CHOICE,
      filter: { ...DEFAULT_CHOICE.filter, orphans: true },
    };
    withNotes(500);
    expect(service.filterOf(choice).orphans).toBe(true);
    withNotes(501);
    expect(service.filterOf(choice).orphans).toBe(true);
  });

  it("reset (the default choice) resolves to the default of the current count", () => {
    withNotes(501);
    expect(service.filterOf(DEFAULT_CHOICE).orphans).toBe(false);
    withNotes(500);
    expect(service.filterOf(DEFAULT_CHOICE).orphans).toBe(true);
  });
});
