import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const html = readFileSync("src/app/app.component.html", "utf8");

/** The columns and the drawer of the phone layout (#152): the switch is in the template of app.component. */
describe("app.component layout switch", () => {
  it("shows the activity bar only on the desktop layout", () => {
    expect(html).toMatch(/@if \(!mobile\(\)\) \{\s*<hx-activity-bar\s+slot="activity"/);
  });

  it("shows no sidebar view on a phone", () => {
    expect(html).toContain("@switch (mobile() ? null : shell.shownView())");
  });

  it("collapses the shell sidebar on a phone", () => {
    expect(html).toContain('[collapsed]="mobile() || shell.shownView() === null"');
  });

  it("shows the right panel (backlinks, outline) only on the desktop layout", () => {
    expect(html).toContain("@if (showPanel() && !mobile())");
  });

  it("renders the bottom bar and the drawer together on a phone", () => {
    expect(html).toMatch(/@if \(mobile\(\)\) \{\s*<app-mobile-bar \/>\s*<app-mobile-drawer/);
  });
});
