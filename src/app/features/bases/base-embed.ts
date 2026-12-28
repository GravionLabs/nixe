import { computed } from "@angular/core";
import type { Signal } from "@angular/core";

import { commandErrorMessage } from "../../core/i18n/command-error";
import { basename, isBasePath, joinPath } from "../../core/markdown/paths";
import { parseWikilinkTarget, resolveWikilink } from "../../core/markdown/wikilink-resolver";
import type { TabsService } from "../../core/tabs/tabs.service";
import type { WorkspaceService } from "../../core/workspace/workspace.service";
import type { BaseBlock } from "./base-block";

/** The `.base` file a base in a note embeds; empty for a tab and a ```base block. */
export class BaseEmbed {
  /** The file and view an embed names; null for a tab and a ```base block. */
  readonly target: ReturnType<typeof parseWikilinkTarget> | null;
  /** The view an embed names, also one that starts with `^`. */
  readonly view: string | null;

  constructor(
    block: BaseBlock | null,
    private readonly workspace: WorkspaceService,
    private readonly tabs: TabsService,
  ) {
    this.target = block && "embed" in block ? parseWikilinkTarget(block.embed) : null;
    this.view = this.target?.heading ?? (this.target?.block ? `^${this.target.block}` : null);
  }

  /**
   * The `.base` file of an embed, relative to the vault, resolved like a link. Null when there is
   * none, undefined while the files of the vault are not listed yet.
   */
  readonly file: Signal<string | null | undefined> = computed(() => {
    if (!this.target) return undefined;
    const files = this.workspace.vaultFiles();
    if (!files) return undefined;
    return resolveWikilink(this.target.note, files.filter(isBasePath));
  });

  /** The `.base` file an embed shows, absolute; null for a tab, a ```base block and a missing file. */
  readonly path = computed(() => {
    const rel = this.file();
    const root = this.workspace.vaultRoot();
    return rel && root ? joinPath(root, rel) : null;
  });

  /** The name of the base the embed shows. */
  name(): string | null {
    return this.target ? basename(this.target.note) : null;
  }

  /** The action of an embed: its file opens in its tab in the YAML mode. */
  async edit(path: string): Promise<void> {
    try {
      await this.tabs.editBase(path);
    } catch (err) {
      // Opening switches the tab, so this component may be gone: the notice goes to the app.
      this.tabs.notice.set(commandErrorMessage(err));
    }
  }
}
