import { Injectable, inject } from "@angular/core";

import { SavedSearchCommandsService } from "../index/saved-search-commands.service";
import { CommandRegistry } from "./command-registry";
import { fileCommands } from "./file.commands";
import { formatCommands } from "./format.commands";
import { gitCommands } from "./git.commands";
import { noteCommands } from "./note.commands";
import { terminalCommands } from "./terminal.commands";
import { viewCommands } from "./view.commands";
import { windowCommands } from "./window.commands";

/**
 * Registers the actions of the app; the menu, the shortcuts and the palette run them by id.
 * The order is the order of registration: where two commands share a key, the first one wins.
 */
@Injectable({ providedIn: "root" })
export class AppCommandsService {
  private readonly registry = inject(CommandRegistry);

  /** Registers the commands by topic; call it once, in an injection context. */
  register(): void {
    const topics = [
      fileCommands,
      noteCommands,
      formatCommands,
      windowCommands,
      gitCommands,
      viewCommands,
      terminalCommands,
    ];
    for (const topic of topics) for (const command of topic()) this.registry.register(command);
    // The commands of the saved searches come and go with the vault: the service keeps them.
    inject(SavedSearchCommandsService);
  }
}
