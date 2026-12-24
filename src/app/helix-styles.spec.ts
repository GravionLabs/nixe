import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

// The helix components (HxTabBar, HxButton, ...) are unstyled without the stylesheet of helix-ui: tokens.css
// carries only the colours, styles.css the component rules. #222: the tab bar rendered as plain stacked text.
describe("global styles in angular.json", () => {
  const angular = JSON.parse(readFileSync(resolve(__dirname, "../../angular.json"), "utf8"));
  const styles: string[] = angular.projects.nixe.architect.build.options.styles;

  it("loads the helix tokens, the helix-ui components and the app frame", () => {
    expect(styles).toContain("node_modules/@gravionlabs/helix-ui/tokens.css");
    expect(styles).toContain("node_modules/@gravionlabs/helix-ui/styles.css");
    expect(styles).toContain("node_modules/@gravionlabs/helix-app/styles.css");
    expect(styles).toContain("node_modules/@gravionlabs/helix-app/workbench.css");
  });

  it("loads the tokens before the components", () => {
    expect(styles.indexOf("node_modules/@gravionlabs/helix-ui/tokens.css")).toBeLessThan(
      styles.indexOf("node_modules/@gravionlabs/helix-ui/styles.css"),
    );
  });

  it("loads the app styles before the frame", () => {
    expect(styles.indexOf("node_modules/@gravionlabs/helix-app/styles.css")).toBeLessThan(
      styles.indexOf("node_modules/@gravionlabs/helix-app/workbench.css"),
    );
  });

  const helixUiCss = readFileSync(
    resolve(__dirname, "../../node_modules/@gravionlabs/helix-ui/styles.css"),
    "utf8",
  );

  it("ships a stylesheet with the tab bar rules", () => {
    expect(helixUiCss).toContain(".hx-tab-bar");
  });

  // A rule is the class followed by its block: `.hx-field-label {` alone does not count for `.hx-field`.
  it.each([".hx-field", ".hx-list-row"])("ships a stylesheet with the %s rule", (selector) => {
    expect(helixUiCss).toMatch(new RegExp(`^\\s*\\${selector}\\s*\\{`, "m"));
  });
});

describe("resize handle of the sidebar", () => {
  const css = readFileSync(resolve(__dirname, "../styles.scss"), "utf8");

  it("draws no gutter lines at rest, the other splitters keep theirs", () => {
    expect(css).toMatch(
      /^\.hx-app-shell-resizer \{\s*--h-splitter-gutter-background: transparent;/m,
    );
  });
});

describe("workspace tab bar", () => {
  const html = readFileSync(
    resolve(__dirname, "features/workspace/workspace.component.html"),
    "utf8",
  );

  it("renders the new-tab button as a helix button", () => {
    expect(html).toMatch(/<button\s+hx-button[^>]*aria-label="New tab"/);
  });
});
