import type { HxMenuItem } from "@gravionlabs/helix-ui";

import type { LinkItem } from "../../core/links/link-list";
import type { TagActionsService } from "./tag-actions.service";

// The menu gives the focus back to its row after the command; the edit starts after that, or the
// field would lose the focus at once and end the edit.
const later = (action: () => void): void => void setTimeout(action);

/** The context menu of a tag in the navigation column. */
export function tagMenu(
  tag: string,
  actions: TagActionsService,
  links: () => readonly LinkItem[],
): HxMenuItem[] {
  return [
    {
      label: tag,
      items: [
        {
          label: $localize`:@@links.menu.rename:Rename`,
          command: () => later(() => actions.beginRename(tag)),
        },
        {
          label: $localize`:@@links.tag.removeFromAll:Remove from all links`,
          command: () => void actions.remove(tag, links()),
        },
      ],
    },
  ];
}
