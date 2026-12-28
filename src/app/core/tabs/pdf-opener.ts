import { InjectionToken } from "@angular/core";

import type { Tab } from "./tab";

/** Opens the file at a path in a tab of its own kind; null when no tab shows it. */
export interface FileOpener {
  open(path: string): Promise<Tab | null>;
}

/**
 * What the general open functions of `TabsService` hand a PDF to. The app provides
 * `PdfTabsService` (`app.config.ts`), which uses `TabsService`: the token keeps the tabs from
 * importing it back. It is looked up when a PDF opens, never before.
 */
export const PDF_OPENER = new InjectionToken<FileOpener>("PDF_OPENER");
