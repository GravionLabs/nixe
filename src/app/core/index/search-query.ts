// The syntax of a search query as the core reads it (src-tauri/src/index/query.rs), for what the
// frontend has to know about a query itself: the Search view and the search of the demo backend.

/** A word (matches as the start of a word) or a quoted phrase (matches exactly). */
export interface SearchTerm {
  text: string;
  phrase: boolean;
  /** A phrase without a word beside other words: it keeps every note, as in the core. */
  ignored?: boolean;
}

/** What a query asks of a note: leaves, combined (`Expr` of the core). */
export type SearchExpr =
  | { kind: "all" | "any"; parts: SearchExpr[] }
  | { kind: "not"; part: SearchExpr }
  | { kind: "text"; term: SearchTerm }
  /**
   * An operand: a `tag:` without `#` (lower-cased), a `path:` prefix, a part of a `file:` name or
   * the name of a `root:` (both lower-cased).
   */
  | { kind: "tag" | "path" | "file" | "root"; value: string }
  /** A `[name]` or `[name:value]` filter on the frontmatter, both lower-cased. */
  | { kind: "property"; name: string; value: string | null }
  /** `line:` or `section:`: one piece of the note satisfies `inner`, which holds text only. */
  | { kind: "line" | "section"; inner: SearchExpr };

export interface SearchQuery {
  expr: SearchExpr;
  /** The tags every hit has. */
  tags: string[];
  /** What closes the quote and the groups the query leaves open. */
  closer: string;
}

/** Groups nested deeper than this are not opened: their parentheses say nothing. */
const MAX_DEPTH = 64;

interface Word {
  text: string;
  /** Written in quotes: a phrase, never an operator. */
  quoted: boolean;
  negated: boolean;
  /** The word stands behind `line:` or `section:`, without parentheses. */
  scope?: Scope;
  /** The word stands behind or inside them: an operand is text. */
  literal?: boolean;
}

type Scope = "line" | "section";

type Property = Extract<SearchExpr, { kind: "property" }>;

type Token =
  | { open: { negated: boolean; scope?: Scope } }
  | { close: true }
  | { filter: Property; negated: boolean }
  | { word: Word };

const SPACE = /[\s\0]/u;

/**
 * The name or the value of a filter from `at` on: its text without the blanks around it, the
 * character that ends it (`]`, or the first `:` after a name) and the position behind that. A value
 * in quotes may hold `]`, `:` and `[`.
 */
function filterPart(
  chars: string[],
  at: number,
  isValue: boolean,
): { text: string; end: string; at: number } | null {
  let text = "";
  while (at < chars.length) {
    const c = chars[at++]!;
    if (c === "]" || (c === ":" && !isValue)) return { text: text.trim(), end: c, at };
    if (c === "[" || c === "\0") return null;
    if (c === '"' && isValue && !text.trim()) {
      const quote = chars.indexOf('"', at);
      const quoted = chars.slice(at, quote).join("");
      if (quote < 0 || quoted.includes("\0")) return null;
      let after = quote + 1;
      while (after < chars.length && /\s/u.test(chars[after]!)) after++;
      return chars[after] === "]" ? { text: quoted, end: "]", at: after + 1 } : null;
    }
    text += c;
  }
  return null;
}

/**
 * The property filter after a `[` at `at - 1` and the position behind it; null when the bracket
 * stays text. A filter has a name, no `[` outside quotes, and a blank, `)` or the end after its `]`.
 */
function property(chars: string[], at: number): { filter: Property; at: number } | null {
  const name = filterPart(chars, at, false);
  if (!name?.text) return null;
  const value = name.end === ":" ? filterPart(chars, name.at, true) : null;
  if (name.end === ":" && !value) return null;
  const end = value?.at ?? name.at;
  const next = chars[end];
  if (next !== undefined && next !== ")" && !SPACE.test(next)) return null;
  return {
    filter: {
      kind: "property",
      name: name.text.toLowerCase(),
      value: value?.text.toLowerCase() || null,
    },
    at: end,
  };
}

const SCOPE = /^(line|section):/u;

/**
 * The `line:` or `section:` at `at`; null before a blank, the end or, inside a group, its `)`:
 * there it is a word.
 */
function scopeOperator(chars: string[], at: number, inGroup: boolean): Scope | null {
  const found = SCOPE.exec(chars.slice(at, at + 8).join(""));
  if (!found) return null;
  const next = chars[at + found[0].length];
  if (next === undefined || SPACE.test(next) || (next === ")" && inGroup)) return null;
  return found[1] as Scope;
}

/**
 * Splits on whitespace; a `"…"` text (also after an operator or a minus) is one word. A `(` groups
 * and a `[` opens a property filter at the start of a term only, and a `)` ends a group unless it
 * answers a `(` inside a word. `line:` and `section:` at the start of a term lead what follows;
 * inside them there is no filter and no further scope.
 */
function tokenize(input: string): { tokens: Token[]; closer: string } {
  const chars = [...input];
  const tokens: Token[] = [];
  /** The `(` not answered yet: of a group or a scope, below the depth limit, or inside a word. */
  const parens: ("group" | "scope" | "dropped" | "text")[] = [];
  let depth = 0;
  let atStart = true;
  let openQuote = false;
  let at = 0;
  const endsGroup = (): boolean => {
    const last = parens.at(-1);
    return last === "group" || last === "scope" || last === "dropped";
  };
  /** The text up to the closing quote, which it passes. */
  const quotedText = (): string => {
    let text = "";
    while (at < chars.length) {
      const c = chars[at++]!;
      if (c === '"' || c === "\0") return text;
      text += c;
    }
    openQuote = true;
    return text;
  };
  while (at < chars.length) {
    if (SPACE.test(chars[at]!)) {
      at++;
      atStart = true;
      continue;
    }
    if (chars[at] === ")" && endsGroup()) {
      at++;
      atStart = false;
      if (parens.pop() !== "dropped") {
        depth--;
        tokens.push({ close: true });
      }
      continue;
    }
    const negated = chars[at] === "-";
    if (negated) {
      at++;
      // A minus right before the end of a group excludes nothing.
      if (chars[at] === ")" && endsGroup()) continue;
    }
    const inScope = parens.includes("scope");
    const scope = (atStart || negated) && !inScope ? scopeOperator(chars, at, endsGroup()) : null;
    if (scope) at += scope.length + 1;
    if ((atStart || negated || scope) && chars[at] === "(") {
      at++;
      if (depth < MAX_DEPTH) {
        depth++;
        parens.push(scope ? "scope" : "group");
        tokens.push({ open: scope ? { negated, scope } : { negated } });
      } else {
        parens.push("dropped");
      }
      atStart = true;
      continue;
    }
    const startsTerm = atStart || negated;
    atStart = false;
    const literal = inScope || !!scope;
    const found = startsTerm && !literal && chars[at] === "[" ? property(chars, at + 1) : null;
    if (found) {
      at = found.at;
      tokens.push({ filter: found.filter, negated });
      continue;
    }
    const quoted = chars[at] === '"';
    let text = "";
    if (quoted) {
      at++;
      text = quotedText();
    } else {
      while (at < chars.length && !SPACE.test(chars[at]!)) {
        const c = chars[at]!;
        if (c === "(") parens.push("text");
        else if (c === ")" && parens.at(-1) === "text") parens.pop();
        else if (c === ")" && parens.length) break;
        at++;
        if (c === '"' && text.endsWith(":")) {
          // `root:"two words"`: the quoted text belongs to the operator.
          text += quotedText();
          break;
        }
        text += c;
      }
    }
    const word: Word = { text, quoted, negated };
    if (scope) word.scope = scope;
    if (literal) word.literal = true;
    tokens.push({ word });
  }
  const group = parens.findIndex((p) => p === "group" || p === "scope");
  const open = group < 0 ? 0 : parens.length - group;
  return { tokens, closer: `${openQuote ? '"' : ""}${")".repeat(open)}` };
}

const OPERATOR = /^(tag|path|file|root):/u;

/** The word or phrase of a token; null for an operand and for a token without anything to find. */
function textTerm({ text, quoted, literal }: Word): SearchTerm | null {
  if (quoted) {
    const words = text.split(/\s+/u).filter(Boolean).join(" ");
    return words ? { text: words.toLowerCase(), phrase: true } : null;
  }
  if (!literal && OPERATOR.test(text)) return null;
  const word = text.replaceAll('"', "");
  return /[\p{L}\p{N}]/u.test(word) ? { text: word.toLowerCase(), phrase: false } : null;
}

function operand(token: string): SearchExpr | null {
  const match = OPERATOR.exec(token);
  if (!match) return null;
  const kind = match[1] as "tag" | "path" | "file" | "root";
  const raw = token.slice(match[0].length);
  const value = {
    tag: () => raw.replace(/^#+/u, "").replace(/\/+$/u, "").toLowerCase(),
    path: () => raw.replace(/^(\.\/)*/u, "").replace(/^\/+/u, ""),
    file: () => raw.toLowerCase(),
    root: () => raw.trim().toLowerCase(),
  }[kind]();
  return value ? { kind, value } : null;
}

/** Whether `expr` is a leaf of one kind, or alternatives of it. */
function only(expr: SearchExpr, kind: SearchExpr["kind"]): boolean {
  return expr.kind === "any" ? expr.parts.every((p) => only(p, kind)) : expr.kind === kind;
}

const anyOf = (parts: SearchExpr[]): SearchExpr =>
  parts.length === 1 ? parts[0]! : { kind: "any", parts };

/** Whether a minus leads the term or group a token starts. */
function isNegated(token: Token): boolean {
  if ("open" in token) return token.open.negated;
  if ("filter" in token) return token.negated;
  return "word" in token && token.word.negated;
}

/** `expr` asked of one line or section, when a `scope` leads it. */
const scoped = (scope: Scope | undefined, expr: SearchExpr): SearchExpr =>
  scope ? { kind: scope, inner: expr } : expr;

/** Reads the expression of the tokens of a query. */
function parse(tokens: Token[]): { expr: SearchExpr; hasOr: boolean } {
  let at = 0;
  let hasOr = false;

  /** What the term or group starting with `token` asks; null when it says nothing. */
  const part = (token: Token): SearchExpr | null => {
    let expr: SearchExpr | null = null;
    let negated = false;
    if ("open" in token) {
      const parts = sequence();
      const group: SearchExpr | null =
        parts.length > 1 ? { kind: "all", parts } : (parts[0] ?? null);
      expr = group && scoped(token.open.scope, group);
      negated = token.open.negated;
    } else if ("filter" in token) {
      expr = token.filter;
      negated = token.negated;
    } else if ("word" in token) {
      const term = textTerm(token.word);
      if (term) expr = scoped(token.word.scope, { kind: "text", term });
      else if (!token.word.quoted && !token.word.literal) expr = operand(token.word.text);
      negated = token.word.negated;
    }
    return expr && negated ? { kind: "not", part: expr } : expr;
  };

  /** The parts of a group, or of the whole query, up to its end; a note matches all of them. */
  const sequence = (): SearchExpr[] => {
    // Each chain is one term or group, or those an `OR` joins.
    const chains: SearchExpr[][] = [];
    // Whether the last one can be joined, so an `OR` can follow it.
    let joinable = false;
    while (at < tokens.length) {
      const token = tokens[at++]!;
      if ("close" in token) break;
      const word = "word" in token ? token.word : null;
      const plain = word && !word.quoted && !word.negated && !word.scope;
      if (joinable && plain && word.text === "OR") {
        const next = tokens[at];
        const usable = next && !("close" in next) && !isNegated(next);
        if (usable) {
          at++;
          const other = part(next);
          if (other) {
            chains.at(-1)!.push(other);
            hasOr = true;
          } else {
            // Nothing to join: the `OR` is a word.
            chains.push([part(token)!]);
            joinable = false;
          }
          continue;
        }
      }
      const negated = isNegated(token);
      const found = part(token);
      joinable = !!found && !negated;
      if (found) chains.push([found]);
    }
    // A note is in one of the named roots, so they are alternatives; all else is asked together.
    const roots: SearchExpr[] = [];
    const texts: SearchExpr[] = [];
    const narrowed: SearchExpr[] = [];
    for (const chain of chains) {
      if (chain.every((e) => only(e, "root"))) {
        roots.push(...chain);
        continue;
      }
      const joined = anyOf(chain);
      (only(joined, "text") ? texts : narrowed).push(joined);
    }
    return [...(roots.length ? [anyOf(roots)] : []), ...texts, ...narrowed];
  };

  return { expr: { kind: "all", parts: sequence() }, hasOr };
}

/**
 * The words and phrases the query looks for, also inside `line:` and `section:`: those that are
 * not below a "not".
 */
export function searchTerms(expr: SearchExpr): SearchTerm[] {
  if (expr.kind === "all" || expr.kind === "any") return expr.parts.flatMap(searchTerms);
  if (expr.kind === "line" || expr.kind === "section") return searchTerms(expr.inner);
  return expr.kind === "text" ? [expr.term] : [];
}

/** Whether a note satisfies `expr`, when `leaf` tells which of its leaves are true for it. */
export function satisfies(expr: SearchExpr, leaf: (leaf: SearchExpr) => boolean): boolean {
  switch (expr.kind) {
    case "all":
      return expr.parts.every((p) => satisfies(p, leaf));
    case "any":
      return expr.parts.some((p) => satisfies(p, leaf));
    case "not":
      return !satisfies(expr.part, leaf);
    default:
      return leaf(expr);
  }
}

/** Whether a note none of whose words are asked for satisfies `expr`; `line:(-a)` excludes only. */
function holdsWithoutTerms(expr: SearchExpr): boolean {
  return satisfies(
    expr,
    (leaf) => (leaf.kind === "line" || leaf.kind === "section") && holdsWithoutTerms(leaf.inner),
  );
}

function requiredTags(expr: SearchExpr): string[] {
  if (expr.kind === "all") return expr.parts.flatMap(requiredTags);
  if (expr.kind === "any") {
    const [first = [], ...rest] = expr.parts.map(requiredTags);
    return first.filter((tag) => rest.every((tags) => tags.includes(tag)));
  }
  return expr.kind === "tag" ? [expr.value] : [];
}

export function parseSearchQuery(input: string): SearchQuery {
  const { tokens, closer } = tokenize(input);
  const { expr, hasOr } = parse(tokens);
  // FTS5 drops a phrase without a word from an implicit `AND`, but not beside an `OR`.
  const terms = searchTerms(expr);
  const hasWord = (term: SearchTerm): boolean => /[\p{L}\p{N}]/u.test(term.text);
  if (!hasOr && terms.some(hasWord)) {
    for (const term of terms) if (!hasWord(term)) term.ignored = true;
  }
  return { expr, tags: requiredTags(expr), closer };
}

/** The expression for a search of one vault, where `root:` says nothing; null when nothing is left. */
function withoutRoots(expr: SearchExpr): SearchExpr | null {
  if (expr.kind === "all" || expr.kind === "any") {
    const parts = expr.parts.map(withoutRoots).filter((p) => p !== null);
    return parts.length ? { kind: expr.kind, parts } : null;
  }
  if (expr.kind === "not") {
    const part = withoutRoots(expr.part);
    return part && { kind: "not", part };
  }
  return expr.kind === "root" ? null : expr;
}

/**
 * The expression to search for; null when the query finds nothing: it is empty, or a note without
 * any of its terms would satisfy it.
 */
export function searchedExpr(query: SearchQuery, workspace: boolean): SearchExpr | null {
  const expr = workspace ? query.expr : withoutRoots(query.expr);
  return expr && !holdsWithoutTerms(expr) ? expr : null;
}

const excludes = (expr: SearchExpr): boolean =>
  expr.kind === "not" ||
  ((expr.kind === "line" || expr.kind === "section") && excludes(expr.inner)) ||
  ((expr.kind === "all" || expr.kind === "any") && expr.parts.some(excludes));

/** Whether a query excludes and finds nothing for that: it has to get a term to look for. */
export function onlyExcludes(input: string, workspace: boolean): boolean {
  const query = parseSearchQuery(input);
  return excludes(query.expr) && !searchedExpr(query, workspace);
}

/** The operator that finds the notes of a tag; a tag with a blank (from the frontmatter) is quoted. */
export function tagOperator(tag: string): string {
  return SPACE.test(tag) ? `tag:"${tag}"` : `tag:#${tag}`;
}
