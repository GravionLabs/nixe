import { Injectable, inject } from "@angular/core";

import { EditorService } from "../editor/editor.service";
import { backend } from "../file/backend";
import { DocumentService } from "../file/document.service";
import { dirname, joinPath } from "../markdown/paths";
import { SettingsService } from "../settings/settings.service";
import { expandTemplate } from "../templates/template-core";
import { vaultDateLocale } from "../templates/template.service";
import { WorkspaceService } from "../workspace/workspace.service";
import type { DailyConfig } from "./daily-core";
import { dailyPath, trimSlashes } from "./daily-core";
import type { DatedKind, DatedNote, Period, PeriodConfig } from "./period-core";
import { datedReader, neighborNote, periodNote } from "./period-core";

/**
 * The daily, weekly and monthly notes: those of today and of the open note, created from their
 * templates, and the ones before and after the open note.
 */
@Injectable({ providedIn: "root" })
export class DailyService {
  private readonly workspace = inject(WorkspaceService);
  private readonly doc = inject(DocumentService);
  private readonly editor = inject(EditorService);
  private readonly settings = inject(SettingsService);

  /** Each key from `.nixe/config.json`, else from the settings. */
  async config(): Promise<DailyConfig> {
    const vault = await backend.dailyNotesConfig().catch(() => null);
    return {
      folder: trimSlashes(vault?.folder ?? "") || trimSlashes(this.settings.dailyFolder()),
      format: vault?.format?.trim() || this.settings.dailyFormat().trim(),
      template: trimSlashes(vault?.template ?? "") || trimSlashes(this.settings.dailyTemplate()),
      locale: await vaultDateLocale(),
    };
  }

  /** Opens the daily note of today; a missing one is created from the template first. */
  async openToday(now: Date = new Date()): Promise<void> {
    const root = this.vaultRoot();
    const config = await this.config();
    const path = joinPath(root, dailyPath(now, config));
    if (!(await backend.isFile(path)))
      await this.create(root, path, config, now, (file) => {
        return $localize`:@@daily.error.templateMissing:Daily note template not found: ${file}:file:`;
      });
    await this.open(path);
  }

  /**
   * Opens the note of the week or month of `day`, without one of today; a missing one is created
   * from its template first.
   */
  async openPeriod(period: Period, now: Date = new Date(), day: Date = now): Promise<void> {
    const root = this.workspace.vaultRoot();
    if (!root)
      throw new Error(
        $localize`:@@periodic.error.noVault:Open a vault to use weekly and monthly notes.`,
      );
    const config = await this.periodConfig(period);
    const { path, filled } = periodNote(period, now, config, day);
    const file = joinPath(root, path);
    if (!(await backend.isFile(file))) {
      await this.create(root, file, config, filled, (template) =>
        period === "week"
          ? $localize`:@@periodic.error.weeklyTemplateMissing:Weekly note template not found: ${template}:file:`
          : $localize`:@@periodic.error.monthlyTemplateMissing:Monthly note template not found: ${template}:file:`,
      );
    }
    await this.open(file);
  }

  /** Opens the weekly note of the day of the open daily note, as `openPeriod` does. */
  async openWeekOfNote(now: Date = new Date()): Promise<void> {
    const { current } = await this.dated(this.vaultRoot());
    if (current?.kind !== "day")
      throw new Error($localize`:@@periodic.error.needsDaily:This command needs a daily note.`);
    await this.openPeriod("week", now, current.day);
  }

  /**
   * Opens the monthly note of the open daily note, or of the first day of the open weekly note, as
   * `openPeriod` does.
   */
  async openMonthOfNote(now: Date = new Date()): Promise<void> {
    const { current } = await this.dated(this.vaultRoot());
    if (!current || current.kind === "month")
      throw new Error(
        $localize`:@@periodic.error.needsDailyOrWeekly:This command needs a daily or weekly note.`,
      );
    await this.openPeriod("month", now, current.day);
  }

  /**
   * Opens the nearest note before the open one, of its kind: daily, weekly or monthly. On any other
   * note the nearest daily note before today.
   */
  previous(now: Date = new Date()): Promise<void> {
    return this.step(-1, now);
  }

  /** As `previous`, for the nearest note after the open one. */
  next(now: Date = new Date()): Promise<void> {
    return this.step(1, now);
  }

  private async step(direction: -1 | 1, now: Date): Promise<void> {
    const root = this.vaultRoot();
    const { current, read } = await this.dated(root);
    const from = current ?? { kind: "day", day: now };
    const found = neighborNote(this.workspace.vaultFiles() ?? [], from, direction, read);
    if (!found) throw new Error(this.noneMessage(from.kind, direction));
    await this.open(joinPath(root, found));
  }

  private noneMessage(kind: DatedKind, direction: -1 | 1): string {
    const before = direction < 0;
    switch (kind) {
      case "day":
        return before
          ? $localize`:@@daily.error.noPrevious:No previous daily note.`
          : $localize`:@@daily.error.noNext:No next daily note.`;
      case "week":
        return before
          ? $localize`:@@periodic.error.noPreviousWeekly:No previous weekly note.`
          : $localize`:@@periodic.error.noNextWeekly:No next weekly note.`;
      case "month":
        return before
          ? $localize`:@@periodic.error.noPreviousMonthly:No previous monthly note.`
          : $localize`:@@periodic.error.noNextMonthly:No next monthly note.`;
    }
  }

  /** The open note, when it is a daily, weekly or monthly one, and the reader that tells so. */
  private async dated(
    root: string,
  ): Promise<{ current: DatedNote | null; read: (path: string) => DatedNote | null }> {
    const path = this.doc.path();
    // Weeks or months that cannot be configured are left out: the daily notes work without them.
    const [day, week, month] = await Promise.all([
      this.config(),
      this.periodConfig("week").catch(() => null),
      this.periodConfig("month").catch(() => null),
    ]);
    const read = datedReader({ day, week, month });
    return {
      current: path?.startsWith(`${root}/`) ? read(path.slice(root.length + 1)) : null,
      read,
    };
  }

  /** Read on every call; the core fills in the defaults, so there are none here. */
  private async periodConfig(period: Period): Promise<PeriodConfig & { template: string }> {
    const vault = await backend.periodicNotesConfig(period);
    return {
      folder: vault.folder ?? "",
      format: vault.format ?? "",
      template: vault.template ?? "",
      locale: await vaultDateLocale(),
    };
  }

  private vaultRoot(): string {
    const root = this.workspace.vaultRoot();
    if (!root) throw new Error($localize`:@@daily.error.noVault:Open a vault to use daily notes.`);
    return root;
  }

  private async create(
    root: string,
    path: string,
    config: Pick<DailyConfig, "template" | "locale">,
    now: Date,
    missing: (file: string) => string,
  ): Promise<void> {
    let text = "";
    if (config.template) {
      const file = /\.md$/iu.test(config.template) ? config.template : `${config.template}.md`;
      text = await backend.readTextFile(joinPath(root, file)).catch(() => {
        throw new Error(missing(file));
      });
    }
    const title = path.slice(path.lastIndexOf("/") + 1).replace(/\.md$/iu, "");
    await backend.createDir(dirname(path));
    await backend.createFile(path);
    if (text)
      await backend.writeTextFile(
        path,
        expandTemplate(text, { title, now, locale: config.locale }),
      );
    await this.workspace.reloadTree();
  }

  private async open(path: string): Promise<void> {
    await this.editor.handle?.flush();
    await this.doc.open(path);
  }
}
