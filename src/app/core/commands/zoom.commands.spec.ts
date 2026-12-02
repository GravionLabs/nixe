import { signal } from "@angular/core";
import { describe, expect, it, vi } from "vitest";

import { PdfFile } from "../pdf/pdf-file";
import type { SettingsService } from "../settings/settings.service";
import type { TabsService } from "../tabs/tabs.service";
import { zoomCommands } from "./zoom.commands";

function setup(pdf: PdfFile | null) {
  const settings = { zoomIn: vi.fn(), zoomOut: vi.fn(), resetZoom: vi.fn() };
  const commands = zoomCommands(
    settings as unknown as SettingsService,
    { activePdf: signal(pdf) } as unknown as TabsService,
  );
  const run = (id: string) => commands.find((c) => c.id === id)!.run();
  return { settings, commands, run };
}

describe("zoom commands", () => {
  it("keep their shortcuts", () => {
    expect(setup(null).commands.map((c) => [c.id, c.shortcut])).toEqual([
      ["zoom-in", "Mod+="],
      ["zoom-out", "Mod+-"],
      ["zoom-reset", "Mod+0"],
    ]);
  });

  it("change the zoom of the notes without an active PDF", () => {
    const { settings, run } = setup(null);

    run("zoom-in");
    run("zoom-out");
    run("zoom-reset");

    expect(settings.zoomIn).toHaveBeenCalledTimes(1);
    expect(settings.zoomOut).toHaveBeenCalledTimes(1);
    expect(settings.resetZoom).toHaveBeenCalledTimes(1);
  });

  it("change only the zoom of an active PDF; reset returns to Fit width", () => {
    const pdf = new PdfFile("/v/doc.pdf", {} as never);
    const { settings, run } = setup(pdf);

    run("zoom-in");
    expect(pdf.zoom()).toBe(110);
    run("zoom-out");
    run("zoom-out");
    expect(pdf.zoom()).toBe(90);
    run("zoom-reset");
    expect(pdf.zoom()).toBeNull();

    expect(settings.zoomIn).not.toHaveBeenCalled();
    expect(settings.zoomOut).not.toHaveBeenCalled();
    expect(settings.resetZoom).not.toHaveBeenCalled();
  });
});
