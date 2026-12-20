import type { ImportReport } from "../file/backend";
import { backend } from "../file/backend";
import { commandErrorMessage } from "../i18n/command-error";

/**
 * The text of the notification for the import of `.obsidian/` into `.nixe/` (#441): what was
 * imported with the files, and that the files are changes of the next Git commit. A failure is
 * named as a warning. `null` when the import had nothing to say.
 */
export function importNotice(report: ImportReport): string | null {
  const parts: string[] = [];
  if (report.written.length > 0) {
    parts.push(
      $localize`:@@workspace.import.done:Imported the settings from ${report.sources.join(", ")}:sources: into ${report.written.join(", ")}:written:. ` +
        $localize`:@@workspace.import.doneHint:The new files are changes of the next commit.`,
    );
  }
  if (report.warnings.length > 0) {
    parts.push(
      $localize`:@@workspace.import.warning:Warning: import of .obsidian/ incomplete (${report.warnings.join("; ")}:warnings:). ` +
        $localize`:@@workspace.import.warningHint:Nixe does not read .obsidian/; what was not imported has its default until you set it in .nixe/config.json.`,
    );
  }
  return parts.length > 0 ? parts.join(" ") : null;
}

/** The import of `.obsidian/` into `.nixe/` (#441); a failure is a warning, the vault opens anyway. */
export async function importObsidian(): Promise<string | null> {
  try {
    return importNotice(await backend.importObsidianSettings());
  } catch (e) {
    return importNotice({ written: [], sources: [], warnings: [commandErrorMessage(e)] });
  }
}
