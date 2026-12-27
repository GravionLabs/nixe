import { signal } from "@angular/core";
import "@angular/localize/init";
import { describe, expect, it } from "vitest";

import { editorPage } from "./editor-page";
import type { SettingsService } from "./settings.service";

describe("editorPage", () => {
  const settings = { autoPair: signal(true), language: signal("en") };
  const items = () =>
    editorPage(settings as unknown as SettingsService).sections()[0]!.items as readonly {
      id: string;
      get(): unknown;
      set(v: unknown): void;
    }[];

  it("lists the settings of the editor (#730)", () => {
    expect(items().map((i) => i.id)).toEqual([
      "math",
      "wrap-code",
      "auto-pair",
      "preview-tabs",
      "link-preview",
      "default-view",
      "properties-display",
    ]);
  });

  it("switches auto-pairing", () => {
    const item = items().find((i) => i.id === "auto-pair")!;
    expect(item.get()).toBe(true);
    item.set(false);
    expect(settings.autoPair()).toBe(false);
  });
});
