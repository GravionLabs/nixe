// @vitest-environment jsdom
import "@angular/compiler";
import { signal } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn() }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn() }));

import type { GitStatus } from "../file/backend";
import { backend } from "../file/backend";
import { IndexService } from "../index/index.service";
import { SettingsService } from "../settings/settings.service";
import { WorkspaceService } from "../workspace/workspace.service";
import { GitService } from "./git.service";

const status: GitStatus = {
  branch: "main",
  changes: [{ path: "pic.png", kind: "added", lfs: true }],
  ahead: 0,
  behind: 0,
  hasRemote: true,
};

describe("GitService.saveAndSync with only files of Git LFS changed", () => {
  beforeAll(() => {
    TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting());
  });

  beforeEach(() => {
    vi.restoreAllMocks();
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        { provide: WorkspaceService, useValue: { vaultRoot: signal("/vault") } },
        { provide: IndexService, useValue: { revision: signal(0) } },
        {
          provide: SettingsService,
          useValue: {
            gitAuthorName: signal(""),
            gitAuthorEmail: signal(""),
            gitEnterpriseHost: signal(""),
            gitEnterpriseClientId: signal(""),
            gitSizeLimitMb: signal(500),
          },
        },
      ],
    });
  });

  async function save(value: GitStatus) {
    vi.spyOn(backend, "gitVaultStatus").mockResolvedValue(value);
    const commit = vi.spyOn(backend, "gitVaultCommit").mockResolvedValue("abc");
    const sync = vi
      .spyOn(backend, "gitVaultSync")
      .mockResolvedValue({ committed: false, pulled: false, pushed: true, conflicts: [] });
    const git = TestBed.inject(GitService);
    await git.refresh();
    await git.saveAndSync("");
    return { commit, sync };
  }

  it("syncs without a save", async () => {
    const { commit, sync } = await save(status);
    expect(commit).not.toHaveBeenCalled();
    expect(sync).toHaveBeenCalled();
  });

  it("asks for the save without a remote, which says why nothing is saved", async () => {
    const { commit, sync } = await save({ ...status, hasRemote: false });
    expect(commit).toHaveBeenCalled();
    expect(sync).not.toHaveBeenCalled();
  });
});
