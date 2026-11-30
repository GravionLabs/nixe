import type { HxMenuItem } from "@gravionlabs/helix-ui";

import type { LinkActionsService } from "./link-actions.service";
import type { LinkItem } from "./link-list";

/** The "…" menu of a card or row. `toggle` marks the link read or unread. */
export function linkMenu(
  link: LinkItem,
  actions: LinkActionsService,
  toggle: (link: LinkItem) => unknown,
): HxMenuItem[] {
  const item = (label: string, command: () => unknown, disabled = false): HxMenuItem => ({
    label,
    disabled,
    command: () => void command(),
  });
  return [
    item("Edit", () => actions.open("edit", link.path)),
    item(link.pinned ? "Unpin" : "Pin", () => actions.setPinned(link, !link.pinned)),
    item(link.status === "read" ? "Mark unread" : "Mark read", () => toggle(link)),
    item("Move to collection", () => actions.open("move", link.path)),
    item("Open original", () => actions.openOriginal(link), !link.url),
    item("Copy URL", () => actions.copyUrl(link), !link.url),
    item("Delete", () => actions.delete(link)),
  ];
}
