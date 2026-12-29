import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (path: string) => readFileSync(path, "utf8");
const app = read("src/app/app.component.html");
const appTs = read("src/app/app.component.ts");
const desktop = read("src/app/features/desktop-shell/desktop-shell.component.html");
const desktopCss = read("src/app/features/desktop-shell/desktop-shell.component.css");
const mobile = read("src/app/features/mobile-shell/mobile-shell.component.html");
const overlays = read("src/app/features/app-overlays/app-overlays.component.html");

/** The declarations of the first rule whose selector is exactly `selector` in `css`. */
function rule(css: string, selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(?:^|\\n)${escaped} \\{([^}]*)\\}`).exec(css)?.[1] ?? "";
}

/** One shell per kind (#1403): the root picks it, each shell holds only its own frame. */
describe("app.component layout switch", () => {
  it("renders the mobile shell or the desktop shell by the shell kind, and the overlays once", () => {
    expect(app).toMatch(
      /@if \(mobile\(\)\) \{\s*<app-mobile-shell \/>\s*\} @else \{\s*<app-desktop-shell \/>\s*\}/,
    );
    expect(app.match(/<app-overlays \/>/g)).toHaveLength(1);
    expect(appTs).toContain("isMobileLayout(this.events.windowWidth(), this.platform)");
  });

  it("marks the host with the class mobile on a phone", () => {
    expect(appTs).toContain('"[class.mobile]": "mobile()"');
  });

  it("leaves no mobile branch in the desktop shell", () => {
    expect(desktop).not.toMatch(/mobile/i);
    expect(desktop).toContain('[collapsed]="shell.shownView() === null"');
    expect(desktop).toContain("@switch (shell.shownView())");
  });

  it("gives the desktop shell the toolbar, the activity bar, the panel, the rail and the status bar", () => {
    expect(desktop).toContain('<app-toolbar slot="toolbar"');
    // The activity bar and the palette button share the activity slot (#1789).
    expect(desktop).toMatch(/<div slot="activity" class="activity">\s*<hx-activity-bar\s/);
    expect(desktop).toMatch(
      /<hx-activity-bar[^>]*\/>\s*<div class="palette-button">\s*<hx-palette-button/,
    );
    expect(desktop).toMatch(/@if \(showPanel\(\)\) \{\s*<div\s+slot="panel"/);
    expect(desktop).toMatch(/@if \(showRail\(\)\) \{\s*<hx-activity-bar\s+slot="activity-end"/);
    expect(desktop).toContain('(selected)="appShell.selectPanel($event)"');
    expect(desktop).toContain('<app-status-bar slot="status" />');
    expect(rule(desktopCss, ".panel.overlay")).toContain("inset-inline-end: 44px");
  });

  it("gives the mobile shell a top bar, the drawer and the note bar, but no desktop frame", () => {
    expect(mobile).toContain("<hx-mobile-shell");
    expect(mobile).toContain("<app-note-bar");
    expect(mobile).toContain("<app-mobile-drawer");
    for (const tag of ["hx-app-shell", "app-status-bar", "hx-activity-bar", 'slot="panel"'])
      expect(mobile).not.toContain(tag);
  });

  it("keeps the dialogs and overlays out of the shells", () => {
    for (const tag of [
      "<hx-toast",
      "<hx-confirm-dialog",
      "<hx-command-palette",
      "<app-photo-inbox",
    ]) {
      expect(overlays).toContain(tag);
      expect(desktop).not.toContain(tag);
      expect(mobile).not.toContain(tag);
      expect(app).not.toContain(tag);
    }
  });
});
