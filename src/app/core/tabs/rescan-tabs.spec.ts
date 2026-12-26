import { describe, expect, it, vi } from "vitest";

import { reloadVaultTabs } from "./rescan-tabs";
import type { TabsService } from "./tabs.service";

/** Tabs that show `paths`, one pane for each list; null is a tab without a file. */
function tabs(...panes: (string | null)[][]) {
  const onExternalChange = vi.fn(async () => undefined);
  const service = {
    panes: () => panes.map((p) => ({ tabs: p.map((path) => ({ doc: { path: () => path } })) })),
    onExternalChange,
  } as unknown as TabsService;
  return { service, onExternalChange };
}

describe("reloadVaultTabs (#1972)", () => {
  it("reads every file of the vault once, in every pane", async () => {
    const { service, onExternalChange } = tabs(["/v/a.md", "/v/b.md", null], ["/v/a.md"]);

    await reloadVaultTabs(service, "/v");

    expect(onExternalChange.mock.calls).toEqual([["/v/a.md"], ["/v/b.md"]]);
  });

  it("leaves a file outside the vault alone", async () => {
    const { service, onExternalChange } = tabs(["/other/a.md", "/vault/a.md"]);

    await reloadVaultTabs(service, "/v");

    expect(onExternalChange).not.toHaveBeenCalled();
  });
});
