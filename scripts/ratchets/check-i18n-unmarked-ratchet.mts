// Unmarked-text ratchet: counts, per file under `src/app/`, the user-visible texts that carry no
// `i18n` attribute and no `$localize`, so they are never extracted and never translated. Templates
// are read with Angular's HTML parser, TypeScript with the compiler API; what counts is listed in
// `docs/ratchets.md`. The heuristics are rough on purpose: a text that must not be translated is left
// out by a rule of `NOT_TRANSLATABLE`, which names why, not by a baseline entry.
// Count baseline (`path` → number).
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import * as path from "node:path";
import { pathToFileURL } from "node:url";
import { Element, HtmlParser, type Node, Text, Block, Expansion } from "@angular/compiler";
import ts from "typescript";

const BASELINE = path.resolve("scripts/ratchets/baselines/i18n-unmarked.json");
// Where the ratchet skill's baseline.mts is installed in this repository.
const HELPER =
  process.env.RATCHET_BASELINE_HELPER ??
  path.resolve(".agents/skills/ratchet/scripts/baseline.mts");
const ROOT = "src/app";

const TEMPLATE_ATTRIBUTES = new Set(["title", "aria-label", "placeholder"]);
/** Object keys, class fields and DOM properties whose string reaches the user. */
const SINK_NAMES = new Set([
  "title",
  "label",
  "message",
  "summary",
  "detail",
  "text",
  "header",
  "heading",
  "description",
  "placeholder",
  "tooltip",
  "ariaLabel",
  "okLabel",
  "cancelLabel",
  "confirmLabel",
  "emptyText",
  "textContent",
  "innerText",
]);
/** `const message = …` is shown later; other variable names are too often data. */
const SINK_VARIABLES = new Set(["message", "notice", "warning", "title", "label"]);
/** Functions whose first argument is shown; `notify.emit` counts as `notify`. */
const SINK_CALLS = new Set(["alert", "ask", "confirm", "message", "notify", "prompt"]);
/** Signals shown to the user: `this.error.set(…)`, `this.tabs.notice.set(…)`. */
const SINK_SIGNAL = /(?:error|notice|message|warning|status)$/i;

/** Texts that read as text but must not be translated; each rule says why. */
export const NOT_TRANSLATABLE: readonly { why: string; pattern: RegExp }[] = [
  { why: "a product name is the same in every language", pattern: /^(?:Nixe|GitHub)$/ },
  { why: "the letter sample of a case or zoom button is a glyph", pattern: /^Aa$/ },
  {
    why: "a CSS font-family list names fonts, ending in a generic family",
    pattern: /,\s*(?:serif|sans-serif|monospace|cursive|fantasy|system-ui)$/,
  },
  {
    why: "file names and paths are what is on disk",
    pattern: /^(?:(?:[\w./-]*\.(?:md|json|ya?ml|base|txt)|[\w./-]*\/)(?:,\s*|\s+|$))+$/,
  },
  {
    // A date format is a code of tokens (YYYY, MM, gggg, [W], ww); the example names it.
    why: "a date format is a code of tokens that the app reads, not a text to translate",
    pattern: /^(?=.*[-/.:,\s])(?:[YMDdWwGgHhms]+|\[[^\]]*\]|[-/.:,\s])+$/,
  },
  {
    // In TypeScript the substitutions of a template literal are `{}` here.
    why: "YAML that the app writes into a file is read by programs",
    pattern: /^(?:\{\})*[a-z]+:(?:\{\}|\n)\s*- [a-z]+: /,
  },
];

const isTranslatable = (text: string): boolean =>
  !NOT_TRANSLATABLE.some(({ pattern }) => pattern.test(text.trim()));

/** A capitalized word or two words: leaves out ids, keys and states such as `idle` or `file.name`. */
const isProse = (text: string): boolean =>
  isTranslatable(text) &&
  (/^[^\p{L}]*\p{Lu}\p{Ll}/u.test(text) || /\p{L}{2,}[,:]?\s|\s\p{L}{2,}/u.test(text));

/** The string literals of a template expression that read as text. */
function quotedTexts(expression: string): number {
  const literals = expression.matchAll(/'((?:[^'\\]|\\.)*)'|"((?:[^"\\]|\\.)*)"|`([^`]*)`/g);
  return [...literals].filter((m) => isProse(m[1] ?? m[2] ?? m[3] ?? "")).length;
}

/** Text with `{{ … }}`: the fixed words count once, else each literal of the expressions. */
function interpolated(value: string): number {
  const expressions: string[] = [];
  const fixed = value.replace(/\{\{([\s\S]*?)\}\}/g, (_, expression: string) => {
    expressions.push(expression);
    return " ";
  });
  if (/\p{L}{2}/u.test(fixed) && isTranslatable(fixed)) return 1;
  return expressions.reduce((sum, expression) => sum + quotedTexts(expression), 0);
}

/** Unmarked texts of an Angular template; `i18n` on an element covers everything inside it. */
export function countTemplate(source: string): number {
  const { rootNodes, errors } = new HtmlParser().parse(source, "template.html", {
    tokenizeExpansionForms: true,
  });
  if (errors.length > 0) throw new Error(errors[0]!.toString());
  const count = (nodes: Node[], marked: boolean): number => {
    let sum = 0;
    for (const node of nodes) {
      if (node instanceof Text) {
        if (!marked) sum += interpolated(node.value);
      } else if (node instanceof Element) {
        if (node.name === "style" || node.name === "script") continue;
        const names = new Set(node.attrs.map((attribute) => attribute.name));
        for (const { name, value } of node.attrs) {
          const bound = /^\[(?:attr\.)?(.*)\]$/.exec(name)?.[1];
          const target = bound ?? name;
          if (!TEMPLATE_ATTRIBUTES.has(target) || names.has(`i18n-${target}`)) continue;
          sum += bound === undefined ? interpolated(value) : quotedTexts(value);
        }
        sum += count(node.children, marked || names.has("i18n"));
      } else if (node instanceof Block) {
        sum += count(node.children, marked);
      } else if (node instanceof Expansion) {
        for (const c of node.cases) sum += count(c.expression, marked);
      }
    }
    return sum;
  };
  return count(rootNodes, false);
}

/** The unmarked literals a sink expression can evaluate to; a `$localize` template is marked. */
function literals(node: ts.Expression): number {
  if (ts.isStringLiteralLike(node)) return isProse(node.text) ? 1 : 0;
  if (ts.isTemplateExpression(node)) {
    const fixed = [node.head.text, ...node.templateSpans.map((s) => s.literal.text)].join("{}");
    if (isProse(fixed)) return 1;
    return node.templateSpans.reduce((sum, span) => sum + literals(span.expression), 0);
  }
  if (ts.isConditionalExpression(node)) return literals(node.whenTrue) + literals(node.whenFalse);
  if (ts.isBinaryExpression(node)) {
    const operator = node.operatorToken.kind;
    const joins =
      operator === ts.SyntaxKind.PlusToken ||
      operator === ts.SyntaxKind.BarBarToken ||
      operator === ts.SyntaxKind.QuestionQuestionToken;
    return joins ? literals(node.left) + literals(node.right) : 0;
  }
  if (ts.isParenthesizedExpression(node) || ts.isAsExpression(node))
    return literals(node.expression);
  return 0;
}

const nameOf = (node: ts.Node | undefined): string => {
  if (!node) return "";
  if (ts.isIdentifier(node) || ts.isStringLiteralLike(node)) return node.text;
  return ts.isPropertyAccessExpression(node) ? node.name.text : "";
};

/** The arguments of a call that are shown to the user. */
function shownArguments(call: ts.CallExpression): ts.Expression[] {
  const callee = call.expression;
  const name = nameOf(callee);
  const [first, second] = call.arguments;
  if (!first) return [];
  const receiver = ts.isPropertyAccessExpression(callee) ? nameOf(callee.expression) : "";
  if (SINK_CALLS.has(name) || (name === "emit" && SINK_CALLS.has(receiver))) return [first];
  if (name === "set" && call.arguments.length === 1 && SINK_SIGNAL.test(receiver)) return [first];
  if (name === "setAttribute" && second && TEMPLATE_ATTRIBUTES.has(nameOf(first))) return [second];
  return [];
}

/** Unmarked string literals passed to the known UI sinks of a TypeScript file. */
export function countTypeScript(source: string): number {
  const file = ts.createSourceFile("source.ts", source, ts.ScriptTarget.Latest);
  let sum = 0;
  const visit = (node: ts.Node): void => {
    if (ts.isPropertyAssignment(node)) {
      if (SINK_NAMES.has(nameOf(node.name))) sum += literals(node.initializer);
    } else if (ts.isPropertyDeclaration(node)) {
      if (SINK_NAMES.has(nameOf(node.name)) && node.initializer) sum += literals(node.initializer);
    } else if (ts.isVariableDeclaration(node)) {
      if (SINK_VARIABLES.has(nameOf(node.name)) && node.initializer)
        sum += literals(node.initializer);
    } else if (
      ts.isBinaryExpression(node) &&
      node.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
      ts.isPropertyAccessExpression(node.left)
    ) {
      if (SINK_NAMES.has(node.left.name.text)) sum += literals(node.right);
    } else if (ts.isCallExpression(node)) {
      for (const argument of shownArguments(node)) sum += literals(argument);
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return sum;
}

function violations(): string[] {
  const lines: string[] = [];
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const file = `${dir}/${entry.name}`;
      if (entry.isDirectory()) walk(file);
      else if (!/\.(?:spec|testing|d)\.ts$/.test(file) && /\.(?:ts|html)$/.test(file)) {
        const count = file.endsWith(".html") ? countTemplate : countTypeScript;
        const n = count(readFileSync(file, "utf8"));
        if (n > 0) lines.push(`${file}\t${n}`);
      }
    }
  };
  if (existsSync(ROOT)) walk(ROOT);
  return lines;
}

function main(flags: string[]): number {
  mkdirSync(path.dirname(BASELINE), { recursive: true });
  const r = spawnSync(
    process.execPath,
    [HELPER, "--baseline", BASELINE, "--kind", "count", ...flags],
    { input: violations().join("\n"), encoding: "utf8" },
  );
  process.stdout.write(r.stdout ?? "");
  process.stderr.write(r.stderr ?? "");
  return r.status ?? 2;
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  process.exitCode = main(process.argv.slice(2)); // --init or --prune from the runner
}
