import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const html = readFileSync("src/app/app.component.html", "utf8");
const css = readFileSync("src/app/app.component.css", "utf8");
const ts = readFileSync("src/app/app.component.ts", "utf8");

/** The declarations of the first rule whose selector is exactly `selector`. */
function rule(selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(?:^|\\n)${escaped} \\{([^}]*)\\}`).exec(css)?.[1] ?? "";
}

/** The columns and the drawer of the phone layout (#152): the switch is in the template of app.component. */
describe("app.component layout switch", () => {
  it("shows the activity bar only on the desktop layout", () => {
    expect(html).toMatch(/@if \(!mobile\(\)\) \{\s*<hx-activity-bar\s+slot="activity"/);
  });

  it("shows no sidebar view on a phone", () => {
    expect(html).toContain("@switch (mobile() ? null : shell.shownView())");
    expect(html).toMatch(
      /@if \(mobile\(\) \? null : shell\.shownPluginView\(\); as panel\) \{\s*<app-plugin-view slot="sidebar"/,
    );
  });

  it("collapses the shell sidebar on a phone", () => {
    expect(html).toContain('[collapsed]="mobile() || shell.shownView() === null"');
  });

  it("shows the right panel (backlinks, outline) only on the desktop layout", () => {
    expect(html).toContain("@if (showPanel() && !mobile())");
  });

  it("puts the right rail beside the panel, only on the desktop layout", () => {
    expect(html).toMatch(
      /@if \(showRail\(\) && !mobile\(\)\) \{\s*<hx-activity-bar\s+slot="activity-end"/,
    );
    expect(html).toContain('[expanded]="showPanel()"');
    expect(html).toContain('(selected)="appShell.selectPanel($event)"');
    expect(rule(".panel.overlay")).toContain("inset-inline-end: 44px");
  });

  it("renders the bottom bar and the drawer together on a phone", () => {
    expect(html).toMatch(/@if \(mobile\(\)\) \{\s*<app-mobile-bar \/>\s*<app-mobile-drawer/);
  });

  it("marks the host with the class mobile on a phone", () => {
    expect(ts).toContain('"[class.mobile]": "mobile()"');
  });

  it("keeps the note clear of the left and right safe areas on a phone (landscape)", () => {
    const content = rule(":host(.mobile) .content");
    expect(content).toContain("padding-left: env(safe-area-inset-left, 0px)");
    expect(content).toContain("padding-right: env(safe-area-inset-right, 0px)");
  });

  it("keeps the note title clear of the top, left and right safe areas", () => {
    const title = rule(".mobile-title");
    expect(title).toContain("env(safe-area-inset-top, 0px)");
    expect(title).toContain("env(safe-area-inset-left, 0px)");
    expect(title).toContain("env(safe-area-inset-right, 0px)");
  });
});
