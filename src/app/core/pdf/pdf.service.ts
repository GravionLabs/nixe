import { Injectable, inject } from "@angular/core";
import { getHxPlatform, getHxPlatformKind } from "@gravionlabs/helix-desktop";
import { openPath } from "@tauri-apps/plugin-opener";

import { backend } from "../file/backend";
import type { RootedPath } from "../workspace/reading-root";
import { locateInRoots, positionKey } from "../workspace/reading-root";
import { WorkspaceService } from "../workspace/workspace.service";
import { PdfFile } from "./pdf-file";
import type { PdfPosition, StoredPdfPosition } from "./pdf-position";
import { parsePdfPosition } from "./pdf-position";
import { openPdfDocument } from "./pdfjs";

/** How long the position must rest before it is written. */
const SAVE_DELAY_MS = 1000;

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

  /** The root and the relative path of the PDF (`locateInRoots`); `null` outside every root. */
  private locate(path: string): RootedPath | null {
    return locateInRoots(path, this.workspace.vaultRoot(), this.workspace.extraRoots());
  }

  /**
   * The saved position of the PDF at `path`, from `.nixe/pdf/` of the vault (#838); nothing saved,
   * a damaged or foreign file or a failure gives `null`. The page is not checked against the
   * document (`clampPdfPosition`).
   */
  async position(path: string): Promise<PdfPosition | null> {
    const at = this.locate(path);
    if (!at) return null;
    try {
      return parsePdfPosition(
        await backend.readPdfPosition(positionKey(at.root, at.rel)),
        at.root,
        at.rel,
      );
    } catch {
      return null;
    }
  }

  private readonly pending = new Map<
    string,
    { position: PdfPosition; timer: ReturnType<typeof setTimeout> }
  >();

  /**
   * Remembers the position of the PDF at `path`: written once it has rested for a second, never
   * waited for. A failed write is not reported; the next position change writes again.
   */
  savePosition(path: string, position: PdfPosition): void {
    const old = this.pending.get(path);
    if (old) clearTimeout(old.timer);
    const timer = setTimeout(() => this.flushPosition(path), SAVE_DELAY_MS);
    this.pending.set(path, { position, timer });
  }

  /** Writes the position of `path` at once when one waits (the tab closes or is hidden). */
  flushPosition(path: string): void {
    const entry = this.pending.get(path);
    if (!entry) return;
    clearTimeout(entry.timer);
    this.pending.delete(path);
    const at = this.locate(path);
    if (!at) return;
    const stored: StoredPdfPosition = {
      root: at.root,
      path: at.rel,
      page: entry.position.page,
      offset: entry.position.offset,
    };
    backend
      .writePdfPosition(positionKey(at.root, at.rel), JSON.stringify(stored))
      .catch(() => undefined);
  }
}
