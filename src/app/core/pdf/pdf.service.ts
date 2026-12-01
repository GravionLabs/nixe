import { Injectable, inject } from "@angular/core";
import { getHxPlatform, getHxPlatformKind } from "@gravionlabs/helix-desktop";
import { openPath } from "@tauri-apps/plugin-opener";

import { backend } from "../file/backend";
import { WorkspaceService } from "../workspace/workspace.service";
import { PdfFile } from "./pdf-file";
import { openPdfDocument } from "./pdfjs";

/** Reads a PDF through the Rust core and parses it with PDF.js (ADR 0013). */
@Injectable({ providedIn: "root" })
export class PdfService {
  private readonly workspace = inject(WorkspaceService);

  /**
   * The one check for platform support: there is no PDF tab on a mobile system (ADR 0013,
   * Platforms), which keeps handing the file to its own viewer.
   */
  readonly tabSupported = getHxPlatformKind(getHxPlatform()) !== "mobile";

  /** Reads and parses the PDF at `path`; fails with the message of the core or of PDF.js. */
  async load(path: string): Promise<PdfFile> {
    const roots = this.workspace
      .extraRoots()
      .map((node) => node.dirPath)
      .filter((dir): dir is string => dir !== null);
    const bytes = await backend.readPdf(path, roots);
    return new PdfFile(path, await openPdfDocument(bytes));
  }

  /** Hands the PDF at `path` to the system opener (where there is no PDF tab). */
  async openWithSystem(path: string): Promise<void> {
    await openPath(path);
  }
}
