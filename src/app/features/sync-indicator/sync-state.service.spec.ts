// @vitest-environment jsdom
import "@angular/compiler";
import { signal } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { beforeAll, describe, expect, it } from "vitest";

import { GitService } from "../../core/git/git.service";
import { WorkspaceService } from "../../core/workspace/workspace.service";
import { SyncStateService } from "./sync-state.service";

function service(files: string[] | null): SyncStateService {
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({
    providers: [
      { provide: GitService, useValue: { status: signal(null), syncState: signal({}) } },
      { provide: WorkspaceService, useValue: { vaultFiles: signal(files) } },
    ],
  });
  return TestBed.inject(SyncStateService);
}

describe("SyncStateService", () => {
  beforeAll(() => {
    TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting());
  });

  it("gives one pair per original, also for a file in a dot folder", () => {
    const s = service([
      ".nixe/config (conflict 2026-12-13 M01).json",
      ".nixe/config.json",
      "a (conflict 2026-12-01 mac).md",
      "a (conflict 2026-12-02 phone).md",
      "a.md",
    ]);
    expect(s.pairs()).toEqual([
      { original: ".nixe/config.json", copy: ".nixe/config (conflict 2026-12-13 M01).json" },
      { original: "a.md", copy: "a (conflict 2026-12-01 mac).md" },
    ]);
    expect(s.conflicts()).toBe(2);
  });

  it("leaves out a copy without its original and a copy of a copy", () => {
    const s = service([
      "b (conflict 2026-12-01 mac).md",
      "c (conflict 2026-12-01 mac) (conflict 2026-12-02 pc).md",
      "c (conflict 2026-12-01 mac).md",
    ]);
    expect(s.pairs()).toEqual([]);
    expect(service(null).conflicts()).toBe(0);
  });
});
