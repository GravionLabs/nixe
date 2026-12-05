import { describe, expect, it, vi } from "vitest";

import type { NewLinkService } from "../../core/links/new-link.service";
import type { LinksViewService } from "./links-view.service";
import { newLinkCommand } from "./new-link.command";

describe("the command New link", () => {
  const openCollection = vi.fn();
  let collection: string | null = null;
  let vault = true;
  const command = newLinkCommand(
    { openCollection } as unknown as NewLinkService,
    { collection: () => collection } as unknown as LinksViewService,
    () => vault,
  );

  it("is in the group File and needs a vault", () => {
    expect(command).toMatchObject({ id: "new-link", group: "File", title: "New link" });
    expect(command.when!()).toBe(true);
    vault = false;
    expect(command.when!()).toBe(false);
  });

  it("has the default shortcut Mod+Alt+N, also handled by the webview", () => {
    expect(command.shortcut).toBe("Mod+Alt+N");
    expect(command.keys).toEqual(["Mod+Alt+N"]);
  });

  it("opens the dialog with the collection chosen in the Links view", () => {
    void command.run();
    expect(openCollection).toHaveBeenLastCalledWith(null);
    collection = "Recipes";
    void command.run();
    expect(openCollection).toHaveBeenLastCalledWith("Recipes");
  });
});
