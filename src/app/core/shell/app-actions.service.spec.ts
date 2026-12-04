// @vitest-environment jsdom
import "@angular/compiler";
import { TestBed } from "@angular/core/testing";
import { BrowserTestingModule, platformBrowserTesting } from "@angular/platform-browser/testing";
import { HxMessageService } from "@gravionlabs/helix-ui";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const finishExport = vi.hoisted(() => vi.fn());
const takePendingExport = vi.hoisted(() => vi.fn());

vi.mock("../file/backend", () => ({ backend: { finishExport, takePendingExport } }));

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

  it("prints the English text when taking the request fails", async () => {
    takePendingExport.mockRejectedValue(permissionDenied);
    await TestBed.inject(AppActionsService).runPendingExport();
    expect(finishExport).toHaveBeenCalledWith(1, permissionDenied.detail);
  });
});
