import type { Command } from "../../core/commands/command-registry";
import type { NewLinkService } from "../../core/links/new-link.service";
import type { LinksViewService } from "./links-view.service";

/** The command "New link": the dialog, with the collection chosen in the Links view. */
export function newLinkCommand(
  newLink: NewLinkService,
  view: LinksViewService,
  inVault: () => boolean,
): Command {
  return {
    id: "new-link",
    icon: "M10 14a4 4 0 0 0 6 .5l3-3a4 4 0 0 0-5.7-5.7l-1.5 1.5M14 10a4 4 0 0 0-6-.5l-3 3a4 4 0 0 0 5.7 5.7l1.5-1.5",
    group: "File",
    title: $localize`:@@command.newLink:New link`,
    shortcut: "Mod+Alt+N",
    keys: ["Mod+Alt+N"],
    when: inVault,
    run: () => newLink.openCollection(view.collection()),
  };
}
