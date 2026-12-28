import { Injectable, inject, signal } from "@angular/core";

import { backend } from "../file/backend";
import { TabsService } from "../tabs/tabs.service";
import { COPY_LOG_LINES } from "./log-level";
import type { LogLevel } from "./log-level";
import { commandErrorMessage } from "../i18n/command-error";
import { pluralForm } from "../i18n/ui-locale";

/** The log commands (#412): show the log in a tab, copy or share its end, open its folder, set its level. */
@Injectable({ providedIn: "root" })
export class LogActionsService {
  private readonly tabs = inject(TabsService);

  /** The folder of `nixe.log`; empty until known or without a log file. */
  readonly folder = signal("");

  /** A share is under way: a second sheet cannot open, `navigator.share` would reject it. */
  private sharing = false;

  /** Opens `nixe.log` as a read-only text in a tab. */
  show(): void {
    this.tabs.openView("log");
  }

  /** Puts the last lines of the log on the clipboard for a bug report. */
  async copy(): Promise<void> {
    try {
      const text = await backend.logRead(COPY_LOG_LINES);
      if (text === "") {
        this.tabs.notice.set($localize`:@@log.empty:The log is empty.`);
        return;
      }
      await navigator.clipboard.writeText(text);
      const count = text.split("\n").length;
      this.tabs.notice.set(
        pluralForm(count) === "one"
          ? $localize`:@@log.copied.one:Copied the last line of the log.`
          : $localize`:@@log.copied.other:Copied the last ${count}:count: lines of the log.`,
      );
    } catch (err) {
      this.tabs.notice.set(
        $localize`:@@log.copyFailed:Copy failed: ${commandErrorMessage(err)}:detail:`,
      );
    }
  }

  /**
   * Hands the last lines of the log to the share sheet of the system (#2014), which the user sends from or
   * closes. Without `navigator.share` nothing happens: the About page offers no action there.
   */
  async share(): Promise<void> {
    if (this.sharing || typeof navigator.share !== "function") return;
    this.sharing = true;
    try {
      const text = await backend.logRead(COPY_LOG_LINES);
      if (text === "") {
        this.tabs.notice.set($localize`:@@log.empty:The log is empty.`);
        return;
      }
      await navigator.share({ text });
    } catch (err) {
      // The user closed the sheet without a target.
      if ((err as { name?: unknown } | null)?.name === "AbortError") return;
      this.tabs.notice.set(
        $localize`:@@log.shareFailed:Sharing failed: ${commandErrorMessage(err)}:detail:`,
      );
    } finally {
      this.sharing = false;
    }
  }

  /** Shows `nixe.log` in the file manager. */
  async reveal(): Promise<void> {
    try {
      await backend.revealPath(await backend.logPath());
    } catch (err) {
      this.tabs.notice.set(
        $localize`:@@log.revealFailed:Could not open the log folder: ${commandErrorMessage(err)}:detail:`,
      );
    }
  }

  /** Reads the folder of the log for the settings page and the About text. */
  async loadFolder(): Promise<void> {
    try {
      this.folder.set(folderOf(await backend.logPath()));
    } catch {
      // No log file (a browser): the settings page names none.
    }
  }

  /** Applies the level at once; the Rust core logs the change. */
  async setLevel(level: LogLevel): Promise<void> {
    try {
      await backend.logSetLevel(level);
    } catch {
      // Without Tauri there is nothing to change.
    }
  }
}

/** The directory of a file path, with either kind of separator. */
export function folderOf(path: string): string {
  const cut = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
  return cut > 0 ? path.slice(0, cut) : path;
}
