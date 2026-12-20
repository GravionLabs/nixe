import type { HxMenuItem } from "@gravionlabs/helix-ui";

import type { FolderRolesService } from "../../core/workspace/folder-roles.service";

/** The context menu entries for the folder role of `dir`. */
export function folderRoleItems(
  folderRoles: FolderRolesService,
  dir: string,
  attempt: (action: () => Promise<unknown>) => void,
): HxMenuItem[] {
  const role = folderRoles.roleOf(dir);
  return [
    {
      label: $localize`:@@sidebar.menu.setRole:Set folder role…`,
      command: () => folderRoles.openDialog(dir),
    },
    ...(role
      ? [
          {
            label: $localize`:@@sidebar.menu.removeRole:Remove folder role`,
            command: () => {
              const rel = folderRoles.relative(dir);
              if (rel !== null) attempt(() => folderRoles.remove(rel));
            },
          },
        ]
      : []),
  ];
}
