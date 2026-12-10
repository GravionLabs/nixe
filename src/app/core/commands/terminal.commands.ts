import { inject } from "@angular/core";

import { TabsService } from "../tabs/tabs.service";
import { TerminalService } from "../terminal/terminal.service";
import type { Command } from "./command-registry";

/** The command id of "Reference the note in the terminal"; the panel lets its shortcut through xterm. */
export const INSERT_NOTE_REFERENCE = "insert-note-reference";

/** The commands that hand the open note to the terminal (#1362); none where there is no terminal. */
export function terminalCommands(): Command[] {
  const terminal = inject(TerminalService);
  const tabs = inject(TabsService);
  if (!terminal.supported) return [];
  /** The file of the note of the active editor tab, in every view mode; null for another view. */
  const note = (): string | null => {
    const tab = tabs.activeTab();
    return tab.view() === null ? tab.doc.path() : null;
  };
  return [
    {
      id: INSERT_NOTE_REFERENCE,
      group: "View",
      title: $localize`:@@command.insertNoteReference:Reference the note in the terminal`,
      shortcut: "Mod+Alt+R",
      keys: ["Mod+Alt+R"],
      when: () => terminal.canReference(note()),
      run: () => terminal.insertReference(note()),
    },
  ];
}
