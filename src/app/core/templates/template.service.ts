import { Injectable, inject } from "@angular/core";

import { EditorService } from "../editor/editor.service";
import { backend } from "../file/backend";
import { DocumentService } from "../file/document.service";
import { basename, joinPath } from "../markdown/paths";
import { SettingsService } from "../settings/settings.service";
import { WorkspaceService } from "../workspace/workspace.service";
import type { DateLocale } from "./template-core";
import { dateLocale, expandTemplate } from "./template-core";

export interface TemplateEntry {
  /** Vault-relative path. */
  path: string;
  /** File name without extension. */
  name: string;
}

function trimSlashes(folder: string): string {
  return folder.replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
}

/** The locale of the date tokens, from the `language` key of the open vault. */
export async function vaultDateLocale(): Promise<DateLocale> {
  try {
    return dateLocale((await backend.vaultLayout())?.language);
  } catch {
    return "en";
  }
}

/** The templates of the vault's template folder, listed by the palette in the `/` mode. */
@Injectable({ providedIn: "root" })
export class TemplateService {
  private readonly workspace = inject(WorkspaceService);
  private readonly doc = inject(DocumentService);
  private readonly editor = inject(EditorService);
  private readonly settings = inject(SettingsService);

  /** The template folder: `.obsidian/templates.json` first, then the setting; null when neither names one. */
  async folder(): Promise<string | null> {
    const fromVault = await backend.templateFolder().catch(() => null);
    return trimSlashes(fromVault ?? "") || trimSlashes(this.settings.templateFolder()) || null;
  }

  /** The Markdown files in the template folder (and below it), by name. */
  async list(): Promise<TemplateEntry[]> {
    if (!this.editor.handle)
      throw new Error($localize`:@@templates.error.noEditor:Open the editor to insert a template.`);
    const folder = await this.folder();
    if (!folder)
      throw new Error(
        $localize`:@@templates.error.noFolder:No template folder: set \`templates.folder\` in .nixe/config.json.`,
      );
    const prefix = `${folder}/`;
    const entries = (this.workspace.vaultFiles() ?? [])
      .filter((p) => p.startsWith(prefix) && /\.md$/iu.test(p))
      .map((path) => ({ path, name: basename(path).replace(/\.md$/iu, "") }))
      .sort((a, b) => a.name.localeCompare(b.name));
    if (!entries.length)
      throw new Error($localize`:@@templates.error.empty:No templates in ${folder}:folder:.`);
    return entries;
  }

  /** Inserts a template into the note in the editor. */
  async insert(entry: TemplateEntry): Promise<void> {
    const root = this.workspace.vaultRoot();
    const handle = this.editor.handle;
    if (!root || !handle)
      throw new Error($localize`:@@templates.error.noEditor:Open the editor to insert a template.`);
    const text = await backend.readTextFile(joinPath(root, entry.path));
    const title = basename(this.doc.path() ?? "").replace(/\.[^.]*$/, "");
    const locale = await vaultDateLocale();
    handle.insertTemplate(expandTemplate(text, { title, now: new Date(), locale }));
  }
}
