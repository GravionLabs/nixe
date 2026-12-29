import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

// ADR 0005: dialogs, menus and the toast come from helix (hx-dialog, hx-menu, hx-toast). A feature that builds
// its own backdrop, menu or toast fails here.
const root = resolve(__dirname);

function files(dir: string, found: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) files(path, found);
    else if (/\.(html|css|scss|ts)$/.test(name) && !/\.(spec|testing)\.ts$/.test(name))
      found.push(path);
  }
  return found;
}

const sources = [...files(root), resolve(root, "../styles.scss")].map((path) => ({
  path,
  text: readFileSync(path, "utf8"),
}));
const rel = (path: string) => path.slice(resolve(root, "..").length + 1);

// The viewer's zoom dialog pans and zooms an image or a diagram; hx-dialog has no such surface.
const ALLOWED_BACKDROP = new Set(["app/features/viewer/viewer.component.html", "styles.scss"]);

describe("helix overlays", () => {
  it("builds no own backdrop", () => {
    const own = sources.filter(
      ({ path, text }) =>
        /(^|[\s."'-])(menu-)?backdrop\b/.test(text.replace(/diagram-dialog-backdrop/g, "")) &&
        !ALLOWED_BACKDROP.has(rel(path)),
    );
    expect(own.map(({ path }) => rel(path))).toEqual([]);
  });

  it("builds no own menu", () => {
    const own = sources.filter(({ path, text }) =>
      (/\.s?css$/.test(path) ? /\.menu\b/ : /role="menu"|role="menuitem|class="menu"/).test(text),
    );
    expect(own.map(({ path }) => rel(path))).toEqual([]);
  });

  it("builds no own toast", () => {
    const own = sources.filter(({ path, text }) =>
      (/\.s?css$/.test(path) ? /\.toast\b/ : /class="toast"/).test(text),
    );
    expect(own.map(({ path }) => rel(path))).toEqual([]);
  });

  it("has no hand-made dialog", () => {
    const own = sources.filter(
      ({ path, text }) => path.endsWith(".html") && /role="dialog"/.test(text),
    );
    expect(own.map(({ path }) => rel(path))).toEqual([]);
  });

  it.each(["palette", "clone", "composer"])("shows %s in an hx-dialog", (name) => {
    const html = readFileSync(resolve(root, `features/${name}/${name}.component.html`), "utf8");
    expect(html).toMatch(/^<hx-dialog\s/);
    expect(html.trimEnd()).toMatch(/<\/hx-dialog>$/);
  });

  // docs/STYLEGUIDE.md, Dialogs: the width of a dialog is its size class.
  const SIZES: Record<string, "sm" | "md" | "lg"> = {
    "app/features/clone/clone.component.html": "md",
    "app/features/composer/composer.component.html": "md",
    "app/features/new-vault/new-vault.component.html": "md",
    "app/features/vault-profiles/repository-review.component.html": "lg",
    "app/features/vault-profiles/save-vault-profile.component.html": "md",
    "app/features/vault-profiles/vault-profiles.component.html": "md",
    "app/features/conflict-bar/conflict-merge.component.html": "lg",
    "app/features/editor/external-compare.component.html": "lg",
    "app/features/folder-role/folder-role.component.html": "md",
    "app/features/highlights/highlight-comment-dialog.component.html": "md",
    "app/features/licenses/licenses-dialog.component.html": "lg",
    "app/features/links/collection-move-dialog.component.html": "md",
    "app/features/links/link-dialog.component.html": "md",
    "app/features/links/new-link.component.html": "md",
    "app/features/note-bar/note-bar.component.html": "md",
    "app/features/palette/palette.component.html": "md",
    "app/features/plugin-modal/plugin-modal.component.html": "md",
    "app/features/release-notes/release-notes-dialog.component.html": "lg",
    "app/features/scripts/script-inputs-dialog.component.html": "md",
    "app/features/scripts/script-name-dialog.component.html": "md",
    "app/features/scripts/script-offered-dialog.component.html": "lg",
    "app/features/scripts/script-trust-dialog.component.html": "lg",
    "app/features/skills/skill-run-dialog.component.html": "md",
    "app/features/tags/tag-rename-dialog.component.html": "md",
    "app/features/workspace/root-choice.component.html": "md",
  };
  const dialogs = sources.flatMap(({ path, text }) =>
    path.endsWith(".html")
      ? // The opening tag; a quoted attribute value may hold a ">".
        (text.match(/<hx-dialog(?=[\s>])(?:"[^"]*"|'[^']*'|[^>"'])*>/g) ?? []).map((tag) => ({
          path: rel(path),
          tag,
        }))
      : [],
  );

  it("lists the size of every hx-dialog", () => {
    expect(dialogs.map(({ path }) => path).toSorted((a, b) => a.localeCompare(b))).toEqual(
      Object.keys(SIZES).toSorted((a, b) => a.localeCompare(b)),
    );
  });

  it.each(dialogs)("gives $path its size class and no own width", ({ path, tag }) => {
    expect(tag).toMatch(new RegExp(`\\ssize="${SIZES[path]}"`));
    expect(tag).not.toMatch(/\s\[?width\]?=/);
  });

  it("has one hx-toast in the overlays of the app", () => {
    const html = readFileSync(
      resolve(root, "features/app-overlays/app-overlays.component.html"),
      "utf8",
    );
    expect(html.match(/<hx-toast/g)).toHaveLength(1);
  });

  it("has one hx-confirm-dialog in the overlays of the app, which answers HxConfirmationService", () => {
    const html = readFileSync(
      resolve(root, "features/app-overlays/app-overlays.component.html"),
      "utf8",
    );
    expect(html.match(/<hx-confirm-dialog/g)).toHaveLength(1);
  });

  it("opens the file tree menus with hx-menu", () => {
    const html = readFileSync(resolve(root, "features/sidebar/sidebar.component.html"), "utf8");
    expect(html.match(/<hx-menu\s/g)).toHaveLength(2);
  });
});
