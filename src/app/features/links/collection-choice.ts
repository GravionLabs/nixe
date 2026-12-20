import { computed, signal } from "@angular/core";

import type { CollectionActionsService } from "./collection-actions.service";

/** The value of the entry "New collection…" in the select of a collection. */
export const NEW_COLLECTION = "\u0000new-collection";

/** An entry of the select of a collection. */
export interface CollectionOption {
  label: string;
  value: string;
}

/**
 * The choice of a collection in a dialog (#1007): the folders and, as the last entry, "New
 * collection…" with a name field. The new collection goes below the collection that was chosen
 * before; it is created when the dialog is saved, before the note is written or moved.
 */
export class CollectionChoice {
  /** The chosen folder, relative to the vault; `NEW_COLLECTION` while a new one is named. */
  readonly folder = signal<string>("");
  /** The folder the new collection goes below. */
  readonly parent = signal<string>("");
  /** The typed name of the new collection. */
  readonly name = signal("");
  readonly creating = computed(() => this.folder() === NEW_COLLECTION);
  /** The collections created here: they stay when the save that follows fails. */
  private readonly created = signal<string[]>([]);

  constructor(
    private readonly actions: CollectionActionsService,
    private readonly linksFolder: () => string,
    initial: string,
    /** Starts with "New collection…" chosen, below the links folder. */
    create = false,
  ) {
    this.folder.set(initial);
    this.parent.set(initial);
    if (create) this.choose(NEW_COLLECTION, this.linksFolder());
  }

  /** The entries of the select: `folders`, the collections created here, "New collection…". */
  options(folders: readonly string[]): CollectionOption[] {
    const all = [...folders, ...this.created().filter((folder) => !folders.includes(folder))];
    return [
      ...all.map((folder) => ({ label: folder, value: folder })),
      { label: $localize`:@@links.collection.new:New collection…`, value: NEW_COLLECTION },
    ];
  }

  /** `parent` is the folder the new collection goes below, when it is not the chosen one. */
  choose(value: string, parent?: string): void {
    if (value === NEW_COLLECTION && !this.creating()) this.parent.set(parent ?? this.folder());
    this.folder.set(value);
  }

  /**
   * The folder to save into. A new collection is created first, with the next free color, and
   * becomes the chosen folder. Rejects, and creates nothing, for a name that is invalid or taken.
   */
  async resolve(): Promise<string> {
    if (!this.creating()) return this.folder();
    const links = this.linksFolder();
    const parent = this.parent();
    const below = parent.startsWith(`${links}/`) ? parent.slice(links.length + 1) : null;
    const collection = await this.actions.create(below, this.name(), false);
    const folder = `${links}/${collection}`;
    this.created.update((all) => [...all, folder]);
    this.name.set("");
    this.folder.set(folder);
    return folder;
  }
}
