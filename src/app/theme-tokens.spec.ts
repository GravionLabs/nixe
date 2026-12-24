import { readFileSync, readdirSync, statSync } from "node:fs";
import { resolve, join } from "node:path";
import { describe, expect, it } from "vitest";

const root = resolve(__dirname, "../..");
const tokens = readFileSync(resolve(root, "node_modules/@gravionlabs/helix-ui/tokens.css"), "utf8");

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sources(path);
    return /\.(css|scss|ts)$/.test(name) && !name.endsWith(".spec.ts") ? [path] : [];
  });
}

describe("helix tokens", () => {
  it("are loaded before the app styles", () => {
    const angular = JSON.parse(readFileSync(resolve(root, "angular.json"), "utf8"));
    const styles: string[] = angular.projects.nixe.architect.build.options.styles;
    expect(styles.indexOf("node_modules/@gravionlabs/helix-ui/tokens.css")).toBeGreaterThanOrEqual(
      0,
    );
    expect(styles.indexOf("node_modules/@gravionlabs/helix-ui/tokens.css")).toBeLessThan(
      styles.indexOf("src/styles.scss"),
    );
  });

  it("are the only colour variables: no own chrome variable, no data-theme", () => {
    const own =
      /--(bg|chrome|fg|muted|border|hover|accent|on-accent|toast-bg|toast-fg|error-bg|error-border|error-fg)(?![\w-])/;
    for (const file of sources(resolve(root, "src"))) {
      const text = readFileSync(file, "utf8");
      expect(text, file).not.toMatch(own);
      expect(text, file).not.toContain("data-theme");
    }
  });
});

// WCAG 2.x contrast of the tokens the chrome uses, resolved through `var()` per scheme.
function declarations(scope: "light" | "dark"): Map<string, string> {
  const out = new Map<string, string>();
  const re = scope === "dark" ? /\.app-dark\{([^}]*)\}/g : /:root,:host\{([^}]*)\}/g;
  for (const [, body] of tokens.matchAll(re)) {
    for (const [, name, value] of body.matchAll(/(--h-[a-z0-9-]+):([^;]+);/g))
      out.set(name, value.trim());
  }
  return out;
}

function resolveColor(scope: "light" | "dark", name: string): string {
  const light = declarations("light");
  const dark = declarations("dark");
  let value = `var(${name})`;
  for (let i = 0; i < 10; i++) {
    const m = value.match(/^var\((--h-[a-z0-9-]+)\)$/);
    if (!m) break;
    value = (scope === "dark" ? dark.get(m[1]) : undefined) ?? light.get(m[1]) ?? "";
  }
  return value;
}

/** A `color-mix(in srgb, X, transparent P%)` laid over the page background; any other value as it is. */
function flatten(scope: "light" | "dark", value: string): string {
  const mix = value.match(/^color-mix\(in srgb, var\((--h-[a-z0-9-]+)\), transparent (\d+)%\)$/);
  if (!mix) return value;
  const top = rgb(resolveColor(scope, mix[1]));
  const under = rgb(resolveColor(scope, "--h-content-background"));
  const alpha = 1 - Number(mix[2]) / 100;
  const channel = (i: number) =>
    Math.round(top[i] * alpha + under[i] * (1 - alpha))
      .toString(16)
      .padStart(2, "0");
  return `#${channel(0)}${channel(1)}${channel(2)}`;
}

function rgb(hex: string): number[] {
  const c = hex.replace("#", "");
  const full = c.length === 3 ? [...c].map((x) => x + x).join("") : c;
  return [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16));
}

function luminance(hex: string): number {
  const c = hex.replace("#", "");
  const full = c.length === 3 ? [...c].map((x) => x + x).join("") : c;
  const [r, g, b] = [0, 2, 4]
    .map((i) => parseInt(full.slice(i, i + 2), 16) / 255)
    .map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

describe.each(["light", "dark"] as const)("contrast in the %s theme", (scope) => {
  const pairs: [string, string][] = [
    ["--h-text-color", "--h-content-background"],
    ["--h-text-color", "--h-surface-frame"],
    ["--h-text-muted-color", "--h-content-background"],
    ["--h-text-muted-color", "--h-surface-frame"],
    ["--h-primary-color", "--h-content-background"],
    ["--h-primary-contrast-color", "--h-primary-color"],
    // The error text is `light-dark(var(--h-red-700), var(--h-red-300))`: the message token is below 4.5:1.
    [scope === "dark" ? "--h-red-300" : "--h-red-700", "--h-message-error-background"],
    ["--h-toast-contrast-color", "--h-toast-contrast-background"],
    // The Git status of the file tree (sidebar.component.css): `light-dark(<color>-700, <color>-300)` on the sidebar.
    ...["amber", "green", "teal"].map((c): [string, string] => [
      `--h-${c}-${scope === "dark" ? 300 : 700}`,
      "--h-surface-frame",
    ]),
  ];
  it.each(pairs)("%s on %s is at least 4.5:1", (fg, bg) => {
    const f = resolveColor(scope, fg);
    const b = flatten(scope, resolveColor(scope, bg));
    expect(f, fg).toMatch(/^#[0-9a-f]{3,6}$/i);
    expect(b, bg).toMatch(/^#[0-9a-f]{3,6}$/i);
    expect(contrast(f, b), `${fg} ${f} on ${bg} ${b}`).toBeGreaterThanOrEqual(4.5);
  });
});

// The colours of diffs and Git states (#1860): `light-dark(var(--h-…), var(--h-…))`.
describe.each(["light", "dark"] as const)("diff and Git colors in the %s theme", (scope) => {
  const styles = readFileSync(resolve(root, "src/styles.scss"), "utf8");
  const sidebar = readFileSync(
    resolve(root, "src/app/features/sidebar/sidebar.component.css"),
    "utf8",
  );
  const pick = (light: string, dark: string) =>
    resolveColor(scope, scope === "dark" ? dark : light);
  const token = (name: string) => {
    const m = styles.match(
      new RegExp(
        `--nixe-${name}-color: light-dark\\(var\\((--h-[a-z0-9-]+)\\), var\\((--h-[a-z0-9-]+)\\)\\)`,
      ),
    );
    expect(m, name).not.toBeNull();
    return pick(m![1], m![2]);
  };
  const git = (selector: string) => {
    const rule = sidebar.slice(sidebar.indexOf(`${selector} .git-status`));
    const m = rule.match(/light-dark\(var\((--h-[a-z0-9-]+)\), var\((--h-[a-z0-9-]+)\)\)/);
    expect(m, selector).not.toBeNull();
    return pick(m![1], m![2]);
  };
  const over = (top: string, alpha: number, under: string) => {
    const [t, u] = [rgb(top), rgb(under)];
    return `#${t
      .map((v, i) =>
        Math.round(v * alpha + u[i] * (1 - alpha))
          .toString(16)
          .padStart(2, "0"),
      )
      .join("")}`;
  };
  const page = () => resolveColor(scope, "--h-content-background");
  const frame = () => resolveColor(scope, "--h-surface-frame");
  const primary = () => resolveColor(scope, "--h-primary-color");
  /** The pairs `[text, background]` below 4.5:1. */
  const below = (...pairs: [string, string][]) =>
    pairs.filter(([fg, bg]) => contrast(fg, bg) < 4.5).map(([fg, bg]) => `${fg} on ${bg}`);

  it.each(["added", "removed"])("%s lines and counts are at least 4.5:1", (name) => {
    const color = token(name);
    const tint = over(color, 0.15, page());
    const text = resolveColor(scope, "--h-text-color");
    expect(below([color, page()], [color, tint], [text, tint])).toEqual([]);
  });

  const icon = (selector: string) => {
    const source = readFileSync(
      resolve(root, "src/app/shared/panel/status-icon.component.ts"),
      "utf8",
    );
    // The selector may share its rule with others: `.deleted, .conflicted {`.
    const value = source.match(new RegExp(`\\${selector}\\b[^{};]*\\{[^}]*`))?.[0] ?? "";
    const own = value.match(/var\(--nixe-([a-z]+)-color\)/);
    if (own) return token(own[1]);
    const m = value.match(/light-dark\(var\((--h-[a-z0-9-]+)\), var\((--h-[a-z0-9-]+)\)\)/);
    expect(m, selector).not.toBeNull();
    return pick(m![1], m![2]);
  };

  it.each(["added", "modified", "deleted", "renamed", "conflicted"])(
    "the %s status icon is at least 4.5:1, also in the current row",
    (kind) => {
      const color = icon(`.${kind}`);
      const pairs = [page(), frame()].flatMap((bg): [string, string][] => [
        [color, bg],
        [color, over(primary(), 0.12, bg)],
      ]);
      expect(below(...pairs)).toEqual([]);
    },
  );

  it.each(["m", "a", "u"])(
    "git-%s in the file tree is at least 4.5:1, also when selected",
    (kind) => {
      expect(
        below(
          [git(`.row.git-${kind}`), frame()],
          [git(`.row.selected.git-${kind}`), over(primary(), 0.3, frame())],
        ),
      ).toEqual([]);
    },
  );
});

// The focus ring (#253) is a non-text indicator: at least 3:1 against the surface it is on.
describe.each(["light", "dark"] as const)("focus ring in the %s theme", (scope) => {
  it.each(["--h-content-background", "--h-surface-frame"])("is at least 3:1 on %s", (bg) => {
    const ring = resolveColor(scope, "--h-focus-ring-color");
    const surface = flatten(scope, resolveColor(scope, bg));
    expect(ring).toMatch(/^#[0-9a-f]{3,6}$/i);
    expect(contrast(ring, surface), `${ring} on ${surface}`).toBeGreaterThanOrEqual(3);
  });
});

describe("focus and motion rules", () => {
  const files = sources(resolve(root, "src"));
  const stylesheet = readFileSync(resolve(root, "src/styles.scss"), "utf8");

  it("leave the focus ring to styles.scss: no component sets an outline of its own", () => {
    for (const file of files.filter((f) => !f.endsWith("styles.scss"))) {
      expect(readFileSync(file, "utf8"), file).not.toMatch(
        /\boutline\s*:\s*(["']?none|0\b|\d|var\()/,
      );
    }
  });

  it("build the ring of styles.scss from the helix tokens", () => {
    for (const [, value] of stylesheet.matchAll(/(?<![-\w])outline\s*:\s*([^;]+);/g)) {
      if (value.trim() === "none") continue;
      expect(value, value).toContain("var(--h-focus-ring-");
    }
  });

  it("fail on an outline: none without a focus-visible replacement", () => {
    const hasRing = /:focus-visible\s*\{[^}]*outline\s*:\s*var\(--h-focus-ring-/.test(stylesheet);
    expect(hasRing).toBe(true);
    const removers = files
      .map((file) => ({ file, text: readFileSync(file, "utf8") }))
      .filter(({ text }) => /outline\s*:\s*["']?(none|0)\b/.test(text));
    for (const { file, text } of removers) {
      expect(
        /:focus-visible|\[data-keyboard-focus\]/.test(text),
        `${file} removes the outline without a replacement`,
      ).toBe(true);
    }
  });

  it("stop transitions, animations and smooth scrolling for prefers-reduced-motion", () => {
    const block =
      stylesheet.match(/@media \(prefers-reduced-motion: reduce\) \{[\s\S]*?\n\}/)?.[0] ?? "";
    expect(block).toContain("animation-duration");
    expect(block).toContain("transition-duration");
    expect(block).toMatch(/scroll-behavior:\s*auto/);
  });

  it("never scroll with behavior: smooth", () => {
    for (const file of files)
      expect(readFileSync(file, "utf8"), file).not.toMatch(/behavior\s*:\s*["']?smooth/);
  });

  it("hold no hardcoded colour in callouts, find hits, embeds and tag chips", () => {
    const viewer = readFileSync(
      resolve(root, "src/app/features/viewer/viewer.component.css"),
      "utf8",
    );
    expect(stylesheet).not.toContain("--callout-rgb");
    expect(viewer).not.toMatch(/rgb\(|#[0-9a-f]{3,8}\b/i);
    expect(
      readFileSync(resolve(root, "src/app/features/search/search.component.css"), "utf8"),
    ).not.toMatch(/gold|#[0-9a-f]{6}/i);
  });
});

describe("graph group colors", () => {
  const stylesheet = readFileSync(resolve(root, "src/styles.scss"), "utf8");
  const doc = readFileSync(resolve(root, "docs/theming.md"), "utf8");

  it.each([1, 2, 3, 4, 5, 6, 7, 8])(
    "group %i has a light and a dark color and is documented",
    (n) => {
      const name = `--nixe-graph-group-${n}`;
      const values = [
        ...stylesheet.matchAll(new RegExp(`${name}: var\\((--h-[a-z]+-\\d+)\\);`, "g")),
      ];
      expect(values).toHaveLength(2);
      expect(values[0]![1]).not.toBe(values[1]![1]);
      expect(doc).toContain(`\`${name}\``);
    },
  );
});
