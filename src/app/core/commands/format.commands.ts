import { inject } from "@angular/core";
import { open } from "@tauri-apps/plugin-dialog";

import { EditorService } from "../editor/editor.service";
import type { FormatAction, InsertAction } from "../editor/format-core";
import { DocumentService } from "../file/document.service";
import { AppActionsService } from "../shell/app-actions.service";
import type { Command } from "./command-registry";

/** The formatting and insert commands of the editor. They have no default shortcut (`Mod+B` is the sidebar). */
export function formatCommands(): Command[] {
  const doc = inject(DocumentService);
  const editor = inject(EditorService);
  const actions = inject(AppActionsService);
  const when = () => doc.path() !== null && editor.editing();
  const edit = (id: string, title: string, run: Command["run"]): Command => ({
    id,
    group: "Edit",
    title,
    when,
    run,
  });
  const command = (action: Exclude<FormatAction, InsertAction>, title: string): Command =>
    edit(`format-${action}`, title, () => editor.handle?.format?.(action));
  const insert = (action: InsertAction, title: string): Command =>
    edit(`insert-${action}`, title, () => editor.handle?.format?.(action));
  const attach = () => {
    // The editor of the note the command ran in, whatever is active when the dialog closes.
    const handle = editor.handle;
    return actions.run(async () => {
      const paths = await open({ multiple: true, directory: false });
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
