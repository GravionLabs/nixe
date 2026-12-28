import type { DialogService } from "../dialog/dialog.service";
import type { RelinkChange } from "../file/backend";

/** Lists the notes whose links a rename or move rewrites and asks whether to go on. */
export function confirmRelink(
  dialog: DialogService,
  changes: RelinkChange[],
  verb = "Rename",
  folder = true,
): Promise<boolean> {
  const shown = changes.slice(0, 10).map((c) => `• ${c.path} (${c.links})`);
  if (changes.length > shown.length)
    shown.push(
      $localize`:@@workspace.relink.more:… and ${changes.length - shown.length}:count: more`,
    );
  return dialog.ask(
    $localize`:@@workspace.relink.message:Links in ${changes.length}:count: note(s) will be updated:\n\n${shown.join("\n")}:list:`,
    {
      title:
        verb === "Move"
          ? $localize`:@@workspace.relink.titleMove:Move`
          : folder
            ? $localize`:@@workspace.relink.titleRenameFolder:Rename folder`
            : $localize`:@@workspace.relink.titleRenameNote:Rename note`,
      okLabel:
        verb === "Move"
          ? $localize`:@@workspace.relink.okMove:Move`
          : $localize`:@@workspace.relink.okRename:Rename`,
    },
  );
}
