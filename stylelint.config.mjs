import { readFileSync } from "node:fs";
import { helixAllow } from "@gravionlabs/helix-lint/stylelint";

/**
 * Stylelint runs the helix-lint preset over the stylesheets (#695): no hex, rgb or hsl colors,
 * font sizes only from the type scale. Exceptions go in `scripts/lint/helix-allow.json`, each with
 * a reason.
 *
 * The colors `src/styles.scss` had when Stylelint reached it (#1389) are frozen in
 * `stylelint-suppressions.json`, the location Stylelint
 * reads by itself, so the gate applies it too: one more of them fails `pnpm lint`, and
 * `src/testing/stylelint-baseline.spec.ts` keeps the counts from holding slack or growing.
 */
const allow = JSON.parse(
  readFileSync(new URL("./scripts/lint/helix-allow.json", import.meta.url), "utf8"),
);

export default {
  extends: ["@gravionlabs/helix-lint/stylelint"],
  // Next to the preset (#695): component CSS styles no native control (the Helix directive owns
  // its look), and the `font` shorthand must not carry a px or rem size (the preset checks only
  // `font-size`).
  rules: {
    // A type selector only: not `.button`, `#input`, `hx-select` or an attribute value.
    "selector-disallowed-list": [/(^|[\s>+~(,])(button|input|select|textarea|progress)(?![\w-])/i],
    "declaration-property-value-disallowed-list": { font: [/\d(px|rem)\b/i] },
  },
  // The gate `check:changed` passes every changed stylesheet; site/ and fixtures/ are not the app,
  // the lint probe breaks rules on purpose (src/testing/lint-probe.spec.ts lints it).
  ignoreFiles: [
    "dist/**",
    "node_modules/**",
    ".angular/**",
    "src-tauri/**",
    "extension/**",
    "site/**",
    "fixtures/**",
    "src/testing/lint-probe/**",
  ],
  overrides: [
    { files: ["**/*.scss"], customSyntax: "postcss-scss" },
    ...allow.stylelint.map((entry) => helixAllow(entry)),
  ],
};
