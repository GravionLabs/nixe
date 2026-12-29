import { inject } from "@angular/core";

import { DialogService } from "../dialog/dialog.service";
import { EditorService } from "../editor/editor.service";
import type { FormatAction, InsertAction } from "../editor/format-core";
import { needsOneSelection } from "../editor/format-core";
import { DocumentService } from "../file/document.service";
import { AppActionsService } from "../shell/app-actions.service";
import type { Command } from "./command-registry";

/** The icons of the commands that have a button in the formatting toolbox (#1211). */
const ICONS: Readonly<Record<string, string>> = {
  "format-bold": "M7 5h6a3.5 3.5 0 0 1 0 7H7zM7 12h7a3.5 3.5 0 0 1 0 7H7z",
  "format-italic": "M11 5h7M6 19h7M14.5 5l-5 14",
  "format-bullet-list": "M9 6h11M9 12h11M9 18h11M4.5 6h.01M4.5 12h.01M4.5 18h.01",
  "format-task": "M4 5h14v14H4zM8 12l3 3 5-6",
  "format-quote": "M5 5v14M10 8h9M10 12h9M10 16h6",
  "insert-callout": "M4 4h16v16H4zM12 8v5M12 16h.01",
  "insert-link":
    "M10 14a4 4 0 0 0 6 0l3-3a4.2 4.2 0 0 0-6-6l-1 1M14 10a4 4 0 0 0-6 0l-3 3a4.2 4.2 0 0 0 6 6l1-1",
  "insert-wikilink": "M7 4H3v16h4M17 4h4v16h-4M10 8H8v8h2M14 8h2v8h-2",
  "insert-attachment":
    "M20 11l-8.5 8.5a5 5 0 0 1-7-7L13 4a3.5 3.5 0 0 1 5 5l-8.5 8.5a2 2 0 0 1-3-3L14 7",
  "insert-table": "M4 5h16v14H4zM4 10h16M12 10v9",
  "insert-code-block": "M8 7l-5 5 5 5M16 7l5 5-5 5M14 5l-4 14",
};

/** The formatting and insert commands of the editor. They have no default shortcut (`Mod+B` is the sidebar). */
export function formatCommands(): Command[] {
  const dialog = inject(DialogService);
  const doc = inject(DocumentService);
  const editor = inject(EditorService);
  const actions = inject(AppActionsService);
  const when = () => doc.path() !== null && editor.editing();
  const edit = (id: string, title: string, run: Command["run"]): Command => ({
    id,
    icon: ICONS[id],
    group: "Edit",
    title,
    when,
    run,
  });
  const command = (action: Exclude<FormatAction, InsertAction>, title: string): Command =>
    edit(`format-${action}`, title, () => editor.handle?.format?.(action));
  const insert = (action: InsertAction, title: string): Command => {
    const command = edit(`insert-${action}`, title, () => editor.handle?.format?.(action));
    if (!needsOneSelection(action)) return command;
    return { ...command, when: () => when() && !editor.multipleSelections() };
  };
  const attach = () => {
    // The editor of the note the command ran in, whatever is active when the dialog closes.
    const handle = editor.handle;
    return actions.run(async () => {
      const paths = await dialog.open({ multiple: true, directory: false });
      if (paths?.length) await handle?.attachPaths(paths, { belowFrontmatter: true });
    });
  };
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
    insert("callout", $localize`:@@command.insert.callout:Insert callout`),
    insert("link", $localize`:@@command.insert.link:Insert link`),
    insert("wikilink", $localize`:@@command.insert.wikilink:Insert wikilink`),
    edit("insert-attachment", $localize`:@@command.insert.attachment:Insert attachment…`, attach),
    insert("table", $localize`:@@command.insert.table:Insert table`),
    insert("code-block", $localize`:@@command.insert.codeBlock:Insert code block`),
  ];
}
