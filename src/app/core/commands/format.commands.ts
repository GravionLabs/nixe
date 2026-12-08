import { inject } from "@angular/core";

import { EditorService } from "../editor/editor.service";
import type { FormatAction } from "../editor/format-core";
import { DocumentService } from "../file/document.service";
import type { Command } from "./command-registry";

/** The formatting commands of the editor. They have no default shortcut (`Mod+B` is the sidebar). */
export function formatCommands(): Command[] {
  const doc = inject(DocumentService);
  const editor = inject(EditorService);
  const when = () => doc.path() !== null && editor.editing();
  const command = (action: FormatAction, title: string): Command => ({
    id: `format-${action}`,
    group: "Edit",
    title,
    when,
    run: () => editor.handle?.format?.(action),
  });
  return [
    command("bold", $localize`:@@command.format.bold:Bold`),
    command("italic", $localize`:@@command.format.italic:Italic`),
    command("heading-1", $localize`:@@command.format.heading1:Heading 1`),
    command("heading-2", $localize`:@@command.format.heading2:Heading 2`),
    command("heading-3", $localize`:@@command.format.heading3:Heading 3`),
    command("heading-4", $localize`:@@command.format.heading4:Heading 4`),
    command("heading-5", $localize`:@@command.format.heading5:Heading 5`),
    command("heading-6", $localize`:@@command.format.heading6:Heading 6`),
    command("heading-none", $localize`:@@command.format.headingNone:Remove heading`),
    command("bullet-list", $localize`:@@command.format.bulletList:Bullet list`),
    command("task", $localize`:@@command.format.task:Task`),
    command("quote", $localize`:@@command.format.quote:Quote`),
  ];
}
