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
});
