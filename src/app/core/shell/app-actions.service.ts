import { Injectable, inject } from "@angular/core";
import { getHxPlatform, getHxPlatformKind } from "@gravionlabs/helix-app";
import { HxMessageService } from "@gravionlabs/helix-ui";

import { ExportService } from "../export/export.service";
import type { ExportFormat } from "../export/export-core";
import { backend, type ExportRequest } from "../file/backend";
import { DocumentService } from "../file/document.service";
import { LogService } from "../log/log.service";
import { WorkspaceService } from "../workspace/workspace.service";
import { commandErrorMessage, errorDetail } from "../i18n/command-error";

/** What the shell does for its commands and events: toasts, errors, opening paths and the export flows. */
@Injectable({ providedIn: "root" })
export class AppActionsService {
  private readonly messages = inject(HxMessageService);
  private readonly log = inject(LogService);
  private readonly exporter = inject(ExportService);
  private readonly doc = inject(DocumentService);
  private readonly workspace = inject(WorkspaceService);

  /** A short notice; messages stack and go away by themselves. */
  showToast(message: string): void {
    this.messages.add({ severity: "info", summary: message, life: 4000 });
  }

  /** An error stays until the user closes it. */
  showError(message: string): void {
    this.log.write("error", message);
    this.messages.add({ severity: "error", summary: message, sticky: true });
  }

  async run(action: () => Promise<unknown>): Promise<void> {
    try {
      await action();
    } catch (err) {
      this.showError(commandErrorMessage(err));
    }
  }

  /** Opens a file, or a folder in the sidebar. */
  async openPath(path: string): Promise<void> {
    await this.run(async () => {
      if (await backend.isDir(path)) await this.workspace.openFolder(path);
      else await this.doc.open(path);
    });
  }

  /** Opens the file or folder passed on the command line, if one is waiting. */
  async openPending(): Promise<boolean> {
    const path = await backend.takePendingFile();
    if (!path) return false;
    await this.openPath(path);
    return true;
  }

  /** Export as HTML asks for the file; PDF and print open the print dialog ("Save as PDF" there). */
  async exportNote(format: ExportFormat | "print"): Promise<void> {
    await this.run(async () => {
      const file = await this.exporter.exportCurrent(format);
      if (file) this.showToast($localize`:@@shell.export.done:Exported ${file}:file:`);
    });
  }

  /** Export folder as site asks for the folder and for where to write the pages. */
  async exportSite(): Promise<void> {
    await this.run(async () => {
      const site = await this.exporter.exportSite();
      if (site)
        this.showToast(
          $localize`:@@shell.export.siteDone:Exported ${site.pages}:pages: pages to ${site.out}:out:`,
        );
    });
  }

  /** `nixe export`: runs the request and, without a window, ends the process with its result. */
  async runPendingExport(): Promise<ExportRequest | null> {
    // The commands of `nixe export` exist only in a desktop build.
    if (getHxPlatformKind(getHxPlatform()) === "mobile") return null;
    let request: ExportRequest | null;
    try {
      request = await backend.takePendingExport();
    } catch (err) {
      // Ends a headless export (a no-op in a normal window), which would otherwise hang hidden.
      await backend.finishExport(1, errorDetail(err)).catch(() => undefined);
      return null;
    }
    if (!request) return null;
    try {
      const file = await this.exporter.runRequest(request);
      if (request.headless) await backend.finishExport(0, file ?? "");
      else if (file) this.showToast($localize`:@@shell.export.done:Exported ${file}:file:`);
    } catch (err) {
      if (request.headless) await backend.finishExport(1, errorDetail(err));
      else this.showError(commandErrorMessage(err));
    }
    return request;
  }
}
