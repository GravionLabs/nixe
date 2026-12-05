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
    group: "File",
    title: "New link",
    shortcut: "Mod+Alt+N",
    keys: ["Mod+Alt+N"],
    when: inVault,
    run: () => newLink.openCollection(view.collection()),
  };
}
