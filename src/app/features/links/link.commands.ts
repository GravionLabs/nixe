import type { Command } from "../../core/commands/command-registry";
import type { LinkActionsService } from "./link-actions.service";
import type { LinkItem } from "./link-list";

/** The actions of the menu of a link as commands for the link note in the active tab. */
export function linkCommands(actions: LinkActionsService): Command[] {
  const command = (
    id: string,
    title: string,
    run: (link: LinkItem) => unknown,
    offered: (link: LinkItem) => boolean = () => true,
  ): Command => ({
    id,
    group: "File",
    title,
    when: () => {
      const link = actions.activeLink();
      return link !== null && offered(link);
    },
    run: () => {
      const link = actions.activeLink();
      return link ? run(link) : undefined;
    },
  });
  return [
    {
      id: "export-links",
      group: "File",
      title: $localize`:@@command.exportLinks:Export links as bookmarks…`,
      when: () => actions.canExport(),
      run: () => actions.exportLinks(),
    },
    command("edit-link", $localize`:@@command.editLink:Edit link`, (link) =>
      actions.open("edit", link.path),
    ),
    command(
      "pin-link",
      $localize`:@@command.pinLink:Pin link`,
      (link) => actions.setPinned(link, true),
      (link) => !link.pinned,
    ),
    command(
      "unpin-link",
      $localize`:@@command.unpinLink:Unpin link`,
      (link) => actions.setPinned(link, false),
      (link) => link.pinned,
    ),
    command(
      "mark-link-read",
      $localize`:@@command.markLinkRead:Mark link read`,
      (link) => actions.setStatus(link, "read"),
      (link) => link.status !== "read",
    ),
    command(
      "mark-link-unread",
      $localize`:@@command.markLinkUnread:Mark link unread`,
      (link) => actions.setStatus(link, "unread"),
      (link) => link.status === "read",
    ),
    command("move-link", $localize`:@@command.moveLink:Move link to collection`, (link) =>
      actions.pickCollection(link),
    ),
    command(
      "open-link-original",
      $localize`:@@command.openLinkOriginal:Open original page of the link`,
      (link) => actions.openOriginal(link),
      (link) => link.url !== null,
    ),
    command(
      "copy-link-url",
      $localize`:@@command.copyLinkUrl:Copy link URL`,
      (link) => actions.copyUrl(link),
      (link) => link.url !== null,
    ),
    command(
      "archive-link-again",
      $localize`:@@command.archiveLinkAgain:Archive link again`,
      (link) => actions.archiveAgain(link),
      (link) => link.url !== null,
    ),
    command("delete-link", $localize`:@@command.deleteLink:Delete link`, (link) =>
      actions.delete(link),
    ),
  ];
}
