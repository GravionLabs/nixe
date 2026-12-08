// @vitest-environment jsdom
import "@angular/compiler";
import { TestBed } from "@angular/core/testing";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { HxMessageService } from "@gravionlabs/helix-ui";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const finishExport = vi.hoisted(() => vi.fn());
const takePendingExport = vi.hoisted(() => vi.fn());
const platform = vi.hoisted(() => ({ kind: "linux" }));

vi.mock("../file/backend", () => ({ backend: { finishExport, takePendingExport } }));
vi.mock("@gravionlabs/helix-app", () => ({
  getHxPlatform: () => platform.kind,
  getHxPlatformKind: (p: string) => p,
}));

import { ExportService } from "../export/export.service";
import { DocumentService } from "../file/document.service";
import { LogService } from "../log/log.service";
import { WorkspaceService } from "../workspace/workspace.service";
import { AppActionsService } from "./app-actions.service";

const permissionDenied = {
  code: "no-permission",
  params: {},
  detail: "/x/out.html: Permission denied (os error 13)",
};

describe("AppActionsService.runPendingExport", () => {
  const runRequest = vi.fn();

  beforeAll(() => {
    TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting());
  });

  beforeEach(() => {
    finishExport.mockReset().mockResolvedValue(undefined);
    takePendingExport.mockReset();
    platform.kind = "linux";
    runRequest.mockReset();
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        { provide: HxMessageService, useValue: { add: vi.fn() } },
        { provide: LogService, useValue: {} },
        { provide: ExportService, useValue: { runRequest } },
        { provide: DocumentService, useValue: {} },
        { provide: WorkspaceService, useValue: {} },
      ],
    });
  });

  it("prints the English text of a failed headless export, not the localized message", async () => {
    takePendingExport.mockResolvedValue({ headless: true });
    runRequest.mockRejectedValue(permissionDenied);
    await TestBed.inject(AppActionsService).runPendingExport();
    expect(finishExport).toHaveBeenCalledWith(1, permissionDenied.detail);
  });

  it("asks for no export on a mobile system, which has no command line", async () => {
    platform.kind = "mobile";
    expect(await TestBed.inject(AppActionsService).runPendingExport()).toBeNull();
    expect(takePendingExport).not.toHaveBeenCalled();
    expect(finishExport).not.toHaveBeenCalled();
  });

  it("prints the English text when taking the request fails", async () => {
    takePendingExport.mockRejectedValue(permissionDenied);
    await TestBed.inject(AppActionsService).runPendingExport();
    expect(finishExport).toHaveBeenCalledWith(1, permissionDenied.detail);
  });
});
