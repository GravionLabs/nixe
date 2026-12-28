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
    const entry = page.sections().flatMap((s) => s.items)[2];
    expect(entry).toMatchObject({ id: "licenses", kind: "action", label: "Licenses" });
    (entry as unknown as { run(): void }).run();
    expect(licenses).toHaveBeenCalledOnce();
  });

  it("has a Release notes entry that opens them (#1990)", () => {
    const releaseNotes = vi.fn();
    const src = { version: () => "1.0.0", releaseNotes } as unknown as SectionSources;
    const page = aboutPage(src, {} as SettingsService);
    const entry = page.sections().flatMap((s) => s.items)[1];
    expect(entry).toMatchObject({
      id: "release-notes",
      kind: "action",
      buttonLabel: "Show release notes",
      description: expect.stringContaining("from GitHub"),
    });
    (entry as unknown as { run(): void }).run();
    expect(releaseNotes).toHaveBeenCalledOnce();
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

  const items = (extra: object) =>
    aboutPage(
      { version: () => "1.0.0", logFolder: () => "/logs", ...extra } as unknown as SectionSources,
      { logLevel: () => "info" } as unknown as SettingsService,
    )
      .sections()
      .flatMap((s) => s.items);

  it("offers Show log and Copy log on the phone, and names no log folder (#2013)", () => {
    const show = vi.fn();
    const copy = vi.fn();
    const phone = items({ phoneLog: { active: () => true, show, copy } });
    expect(phone.map((i) => i.id)).toEqual([
      "version",
      "release-notes",
      "licenses",
      "show-log",
      "copy-log",
      "log-level",
    ]);
    expect(phone[3]).toMatchObject({ kind: "action", buttonLabel: "Show log" });
    expect(phone[4]).toMatchObject({ kind: "action", buttonLabel: "Copy log" });

    (phone[3] as unknown as { run(): void }).run();
    expect(show).toHaveBeenCalledOnce();
    expect(copy).not.toHaveBeenCalled();
    (phone[4] as unknown as { run(): void }).run();
    expect(copy).toHaveBeenCalledOnce();
    expect(show).toHaveBeenCalledOnce();
  });

  it("names the log folder and offers no log action on the desktop (#2013)", () => {
    const phoneLog = { active: () => false, show: vi.fn(), copy: vi.fn() };
    expect(items({ phoneLog }).map((i) => i.id)).toEqual([
      "version",
      "release-notes",
      "licenses",
      "log-folder",
      "log-level",
    ]);
  });

  it("offers Share log next to Show log and Copy log where the app can share (#2014)", () => {
    const shareLog = vi.fn();
    const phoneLog = { active: () => true, show: vi.fn(), copy: vi.fn() };
    const phone = items({ phoneLog, shareLog });
    expect(phone.map((i) => i.id)).toEqual([
      "version",
      "release-notes",
      "licenses",
      "show-log",
      "copy-log",
      "share-log",
      "log-level",
    ]);
    expect(phone[5]).toMatchObject({ kind: "action", buttonLabel: "Share log" });
    expect(shareLog).not.toHaveBeenCalled();
    (phone[5] as unknown as { run(): void }).run();
    expect(shareLog).toHaveBeenCalledOnce();

    // The wide layout of the iPad keeps it.
    const wide = items({ phoneLog: { ...phoneLog, active: () => false }, shareLog });
    expect(wide.map((i) => i.id)).toContain("share-log");
    expect(items({ phoneLog }).map((i) => i.id)).not.toContain("share-log");
  });
});
