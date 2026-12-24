import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (path: string) => readFileSync(path, "utf8").replace(/\s+/g, " ");

/**
 * Labels of Helix components that show only in a state the specs do not render; `i18n:check` requires their
 * German text once they are marked.
 */
describe("labels of Helix set from Nixe", () => {
  it.each([
    ["mobile-shell", 'closeLabel="Close" i18n-closeLabel="@@mobile.menu.close"'],
    ["workspace", 'unreadLabel="Unread" i18n-unreadLabel="@@workspaces.tab.unread"'],
  ])("marks the label in %s", (name, attributes) => {
    expect(read(`src/app/features/${name}/${name}.component.html`)).toContain(attributes);
  });
});
