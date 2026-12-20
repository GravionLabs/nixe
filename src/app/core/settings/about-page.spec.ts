import "@angular/localize/init";
import { describe, expect, it, vi } from "vitest";

import { aboutPage } from "./about-page";
import type { SectionSources } from "./builtin-sections";
import type { SettingsService } from "./settings.service";

describe("about page", () => {
  it("has a Licenses entry that opens the notices (#1662)", () => {
    const licenses = vi.fn();
    const src = { version: () => "1.0.0", licenses } as unknown as SectionSources;
    const page = aboutPage(src, {} as SettingsService);
    const entry = page.sections().flatMap((s) => s.items)[1];
    expect(entry).toMatchObject({ id: "licenses", kind: "action", label: "Licenses" });
    (entry as unknown as { run(): void }).run();
    expect(licenses).toHaveBeenCalledOnce();
  });

  it("has a check for updates only where the app gives one (#1627)", () => {
    const checkUpdates = vi.fn();
    const items = (extra: object) =>
      aboutPage(
        { version: () => "1.0.0", ...extra } as unknown as SectionSources,
        {} as SettingsService,
      )
        .sections()
        .flatMap((s) => s.items);
    expect(items({}).some((i) => i.id === "check-updates")).toBe(false);

    const entry = items({ checkUpdates }).find((i) => i.id === "check-updates");
    expect(entry).toMatchObject({ kind: "action", buttonLabel: "Check for updates" });
    expect(checkUpdates).not.toHaveBeenCalled();
    (entry as unknown as { run(): void }).run();
    expect(checkUpdates).toHaveBeenCalledOnce();
  });
});
