import { readFileSync } from "node:fs";
import ts from "typescript";
import { describe, expect, it } from "vitest";

/**
 * #1389: a rule that a lint config turns off or lowers names its reason in a comment, on the line
 * above or on the same line.
 */
const CONFIGS = [".oxlintrc.json", "eslint.config.mjs", "stylelint.config.mjs"];

const propertyName = (property: ts.PropertyAssignment) =>
  ts.isStringLiteral(property.name) || ts.isIdentifier(property.name) ? property.name.text : "";

/** Whether the value of a rule turns it off or lowers it to a warning. */
function isLowered(value: ts.Expression, stylelint: boolean): boolean {
  const first = ts.isArrayLiteralExpression(value) ? value.elements[0] : value;
  if (stylelint) {
    // Stylelint turns a rule off with null and lowers it with `severity: "warning"`.
    return (
      first?.kind === ts.SyntaxKind.NullKeyword ||
      /severity["']?\s*:\s*["']warning/.test(value.getText())
    );
  }
  if (!first) return false;
  if (ts.isStringLiteral(first)) return ["off", "warn", "allow"].includes(first.text);
  return ts.isNumericLiteral(first) && Number(first.text) < 2;
}

/** The rules of a config that are off or lowered without a comment. */
function withoutReason(file: string, text: string): string[] {
  const kind = file.endsWith(".json") ? ts.ScriptKind.JSON : ts.ScriptKind.JS;
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, kind);
  const lines = text.split("\n");
  const found: string[] = [];

  const hasComment = (line: number) =>
    /^\s*(\/\/|\/\*|\*)/.test(lines[line - 1] ?? "") ||
    // Strings out first: a `//` inside one is no comment.
    /\/\/|\/\*/.test(lines[line]!.replace(/"(\\.|[^"\\])*"|'(\\.|[^'\\])*'/g, ""));

  const visit = (node: ts.Node) => {
    if (
      ts.isPropertyAssignment(node) &&
      ["rules", "categories"].includes(propertyName(node)) &&
      ts.isObjectLiteralExpression(node.initializer)
    ) {
      for (const rule of node.initializer.properties) {
        if (!ts.isPropertyAssignment(rule)) continue;
        if (!isLowered(rule.initializer, file.startsWith("stylelint"))) continue;
        const { line } = source.getLineAndCharacterOfPosition(rule.getStart());
        if (!hasComment(line)) found.push(propertyName(rule));
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

describe("lint configs", () => {
  it("reports a rule that is off or lowered without a comment", () => {
    const oxlint = `{
      "rules": {
        "a": "off",
        "b": "error",
        // Why c is off.
        "c": "off",
        "d": ["warn", { "url": "https://example.org" }],
        "e": "off", // Why e is off.
        "f": "allow"
      },
      "overrides": [{ "rules": { "g": 0 } }]
    }`;
    expect(withoutReason(".oxlintrc.json", oxlint)).toEqual(["a", "d", "f", "g"]);
    expect(
      withoutReason("eslint.config.mjs", `export default [{ rules: { h: 1, i: 2 } }];`),
    ).toEqual(["h"]);
    const stylelint = `export default {
      rules: {
        j: null,
        k: [1],

        l: [/x/, { severity: "warning" }],
      },
    };`;
    expect(withoutReason("stylelint.config.mjs", stylelint)).toEqual(["j", "l"]);
  });

  it.each(CONFIGS)("%s names a reason for every rule it turns off or lowers", (file) => {
    expect(withoutReason(file, readFileSync(file, "utf8"))).toEqual([]);
  });
});
