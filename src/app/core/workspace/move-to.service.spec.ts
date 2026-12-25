// @vitest-environment jsdom
import "@angular/compiler";
import { signal } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { beforeAll, describe, expect, it, vi } from "vitest";

import { PaletteService } from "../commands/palette.service";
import type { PaletteChoice } from "../commands/palette.service";
import { backend } from "../file/backend";
import { AppActionsService } from "../shell/app-actions.service";
import { MoveToService } from "./move-to.service";
import { VaultOpsService } from "./vault-ops.service";
import { WorkspaceService } from "./workspace.service";
import { WorkspacesService } from "./workspaces.service";

beforeAll(() => {
  TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting());
});

describe("MoveToService (#1944)", () => {
  it("offers a folder neither itself nor a folder below it", async () => {
    vi.spyOn(backend, "listFolders").mockResolvedValue(["a", "a/b", "a/b/c", "a/bc", "d"]);
    const choose = vi.fn<(choices: PaletteChoice[], title: string) => void>();
    const move = vi.fn<VaultOpsService["move"]>().mockResolvedValue([]);
    TestBed.configureTestingModule({
      providers: [
        { provide: PaletteService, useValue: { choose } },
        { provide: VaultOpsService, useValue: { move } },
        {
          provide: WorkspaceService,
          useValue: { vaultRoot: signal("/v"), extraRoots: signal([]) },
        },
        { provide: WorkspacesService, useValue: {} },
        { provide: AppActionsService, useValue: { run: (action: () => unknown) => action() } },
      ],
    });
    const moved = vi.fn();
    await TestBed.inject(MoveToService).choose("/v/a/b", moved);
    const choices = choose.mock.calls[0][0].filter((c) => !c.current);
    expect(choices.map((c) => c.label)).toEqual(["/ (vault root)", "a/bc", "d"]);
    // A move the user declines moves nothing.
    await choices[2].run();
    expect(move).toHaveBeenCalledWith(["/v/a/b"], "/v/d");
    expect(moved).not.toHaveBeenCalled();
  });
});
