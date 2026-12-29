import type { HxMenuItem } from "@gravionlabs/helix-ui";

// The menu gives the focus back to its row after the command; the action starts after that, or the
// row would take the focus from the dialog or the search.
const later = (action: () => void): void => void setTimeout(action);

/** The context menu of a tag in the Tags view. */
export function tagMenu(
  tag: string,
  actions: { rename: () => void; addToSearch: () => void },
): HxMenuItem[] {
  return [
    {
      label: tag,
      items: [
        {
          label: $localize`:@@tags.menu.rename:Rename…`,
          command: () => later(actions.rename),
        },
        {
          label: $localize`:@@tags.menu.addToSearch:Add to search`,
          command: () => later(actions.addToSearch),
        },
      ],
    },
  ];
}
