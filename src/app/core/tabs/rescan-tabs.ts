import { joinPath } from "../markdown/paths";
import type { TabsService } from "./tabs.service";

/** The vault was scanned again after lost events: every tab of a file below `root` reads it. */
export async function reloadVaultTabs(tabs: TabsService, root: string): Promise<void> {
  const prefix = `${joinPath(root)}/`;
  const paths = new Set(
    tabs.panes().flatMap((pane) => pane.tabs.map((tab) => tab.doc.path() ?? "")),
  );
  await Promise.all(
    [...paths].filter((path) => path.startsWith(prefix)).map((path) => tabs.onExternalChange(path)),
  );
}
