import { Injectable, computed, inject, signal } from "@angular/core";

import { FolderRolesService } from "../workspace/folder-roles.service";
import { WorkspaceService } from "../workspace/workspace.service";

/** The folder of the links without a `links` folder role. */
export const DEFAULT_LINKS_FOLDER = "Links";

/** The dialog "New link": the folder (vault-relative) it starts with. */
export interface NewLinkDialog {
  folder: string;
  /** A URL the dialog starts with; the clipboard is not read then. */
  url?: string;
}

/** Opens the dialog "New link" and knows which folders a new link can go to. */
@Injectable({ providedIn: "root" })
export class NewLinkService {
  private readonly workspace = inject(WorkspaceService);
  private readonly roles = inject(FolderRolesService);

  /** The links folder, relative to the vault. */
  readonly linksFolder = computed(
    () => this.roles.roles().find((r) => r.role === "links")?.path ?? DEFAULT_LINKS_FOLDER,
  );
  /** The dialog, or null while it is closed. */
  readonly dialog = signal<NewLinkDialog | null>(null);

  /** The vault-relative folder at the absolute `path`, when a link can be saved there. */
  folderOf(path: string): string | null {
    const rel = this.roles.relative(path);
    const links = this.linksFolder();
    if (rel === null || (rel !== links && !rel.startsWith(`${links}/`))) return null;
    // Hidden folders such as `.archive` are no collections.
    const below = rel.slice(links.length).split("/");
    return below.some((part) => part.startsWith(".")) ? null : rel;
  }

  /** Opens the dialog for a collection (a folder below the links folder), else the links folder. */
  openCollection(collection: string | null, url?: string): void {
    const links = this.linksFolder();
    this.open(collection ? `${links}/${collection}` : links, url);
  }

  /** Opens the dialog for the folder at the absolute `path`; nothing for a folder elsewhere. */
  openFolder(path: string): void {
    const folder = this.folderOf(path);
    if (folder !== null) this.open(folder);
  }

  close(): void {
    this.dialog.set(null);
  }

  /** A dialog that is open keeps what was typed into it. */
  private open(folder: string, url?: string): void {
    if (this.workspace.vaultRoot() === null || this.dialog()) return;
    this.dialog.set(url ? { folder, url } : { folder });
  }
}
