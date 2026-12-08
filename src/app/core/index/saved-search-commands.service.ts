import { Injectable, effect, inject, untracked } from "@angular/core";

import { CommandRegistry, type Command } from "../commands/command-registry";
import { SavedSearchesService, type SavedSearch } from "./saved-searches.service";

/** What the id of the command of a saved search starts with; the rest is its name. */
export const SAVED_SEARCH_COMMAND_PREFIX = "saved-search:";

/** One command *Search: <name>* per saved search of the vault (#1223), following the list. */
@Injectable({ providedIn: "root" })
export class SavedSearchCommandsService {
  private readonly registry = inject(CommandRegistry);
  private readonly savedSearches = inject(SavedSearchesService);

  constructor() {
    effect((onCleanup) => {
      const searches = this.savedSearches.searches();
      // `register` and its removal bump a signal of the registry: neither may be tracked here.
      const removers = untracked(() =>
        searches.map((search) => this.registry.register(this.command(search))),
      );
      onCleanup(() => untracked(() => removers.forEach((remove) => remove())));
    });
  }

  private command(search: SavedSearch): Command {
    return {
      id: `${SAVED_SEARCH_COMMAND_PREFIX}${search.name}`,
      group: "Navigate",
      title: $localize`:Command that runs a saved search@@command.savedSearch:Search: ${search.name}:name:`,
      detail: search.query,
      run: () => this.savedSearches.run(search),
    };
  }
}
