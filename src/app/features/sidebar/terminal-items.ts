import type { HxMenuItem } from "@gravionlabs/helix-ui";

import type { ShortcutService } from "../../core/commands/shortcut.service";
import { INSERT_NOTE_REFERENCE } from "../../core/commands/terminal.commands";
import type { TerminalService } from "../../core/terminal/terminal.service";

/** The entry that writes the reference of the vault file `file` into the terminal (#1362). */
export function terminalItems(
  terminal: TerminalService,
  shortcuts: ShortcutService,
  file: string,
): HxMenuItem[] {
  if (!terminal.canReference(file)) return [];
  return [
    {
      label: $localize`:@@sidebar.menu.referenceInTerminal:Reference in terminal`,
      badge: shortcuts.display(INSERT_NOTE_REFERENCE),
      command: () => void terminal.insertReference(file),
    },
  ];
}
