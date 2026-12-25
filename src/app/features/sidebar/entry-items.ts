import type { HxMenuItem } from "@gravionlabs/helix-ui";

/**
 * The context menu entries that change the file or folder they were opened on. `move` is null for
 * an entry that cannot be moved, a root of the workspace.
 */
export function entryItems(actions: {
  rename: () => void;
  move: (() => void) | null;
  trash: () => void;
}): HxMenuItem[] {
  return [
    { label: $localize`:@@sidebar.menu.rename:Rename`, command: actions.rename },
    ...(actions.move
      ? [{ label: $localize`:@@sidebar.menu.moveTo:Move to…`, command: actions.move }]
      : []),
    { label: $localize`:@@sidebar.menu.delete:Delete`, command: actions.trash },
  ];
}
