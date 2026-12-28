// The syntax of a search query as the core reads it (src-tauri/src/index/query.rs), for what the
// frontend has to know about a query itself: the Search view and the search of the demo backend.

/** A word (matches as the start of a word) or a quoted phrase (matches exactly). */
export interface SearchTerm {
  text: string;
  phrase: boolean;
}

export interface SearchFilters {
  /** `tag:` operands without `#`, lower-cased. */
  tags: string[];
  /** `path:` operands: a vault-relative prefix. */
  paths: string[];
  /** `file:` operands, lower-cased: parts of the file name. */
  files: string[];
  /** `root:` operands: names of workspace roots, lower-cased. */
  roots: string[];
}

export interface SearchQuery extends SearchFilters {
  /** A note matches every group, and a group by any of its terms (`OR`). */
  groups: SearchTerm[][];
  /** What has a leading minus: a note matching any of it is left out. */
  not: SearchFilters & { terms: SearchTerm[] };
}

interface Token {
  text: string;
  quoted: boolean;
  negated: boolean;
}

const SPACE = /[\s\0]/u;

/** Splits on whitespace; a `"…"` group (also after an operator or a minus) is one token. */
function tokenize(input: string): Token[] {
  const chars = [...input];
  const out: Token[] = [];
  let at = 0;
  /** The text up to the closing quote, which it passes. */
  const quotedText = (): string => {
    let text = "";
    while (at < chars.length) {
      const c = chars[at++]!;
      if (c === '"' || c === "\0") break;
      text += c;
    }
    return text;
  };
  while (at < chars.length) {
    if (SPACE.test(chars[at]!)) {
      at++;
      continue;
    }
    const negated = chars[at] === "-";
    if (negated) at++;
    const quoted = chars[at] === '"';
    let text = "";
    if (quoted) {
      at++;
      text = quotedText();
    } else {
      while (at < chars.length && !SPACE.test(chars[at]!)) {
        const c = chars[at++]!;
        if (c === '"' && text.endsWith(":")) {
          // `root:"two words"`: the quoted text belongs to the operator.
          text += quotedText();
          break;
        }
        text += c;
      }
    }
    out.push({ text, quoted, negated });
  }
  return out;
}

const OPERATOR = /^(tag|path|file|root):/u;

/** The word or phrase of a token; null for an operand and for a token without anything to find. */
function textTerm({ text, quoted }: Token): SearchTerm | null {
  if (quoted) {
    const words = text.split(/\s+/u).filter(Boolean).join(" ");
    return words ? { text: words.toLowerCase(), phrase: true } : null;
  }
  if (OPERATOR.test(text)) return null;
  const word = text.replaceAll('"', "");
  return /[\p{L}\p{N}]/u.test(word) ? { text: word.toLowerCase(), phrase: false } : null;
}

function operand(filters: SearchFilters, token: string): void {
  const match = OPERATOR.exec(token);
  if (!match) return;
  const value = token.slice(match[0].length);
  const [list, text] = {
    tag: [filters.tags, value.replace(/^#+/u, "").replace(/\/+$/u, "").toLowerCase()],
    path: [filters.paths, value.replace(/^(\.\/)*/u, "").replace(/^\/+/u, "")],
    file: [filters.files, value.toLowerCase()],
    root: [filters.roots, value.trim().toLowerCase()],
  }[match[1] as "tag" | "path" | "file" | "root"] as [string[], string];
  if (text) list.push(text);
}

export function parseSearchQuery(input: string): SearchQuery {
  const filters = (): SearchFilters => ({ tags: [], paths: [], files: [], roots: [] });
  const query: SearchQuery = { ...filters(), groups: [], not: { ...filters(), terms: [] } };
  const tokens = tokenize(input);
  let afterTerm = false;
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i]!;
    if (afterTerm && !token.quoted && !token.negated && token.text === "OR") {
      const next = tokens[i + 1];
      const term = next && !next.negated ? textTerm(next) : null;
      if (term) {
        query.groups.at(-1)!.push(term);
        i++;
        continue;
      }
    }
    afterTerm = false;
    const term = textTerm(token);
    if (term) {
      if (token.negated) query.not.terms.push(term);
      else {
        query.groups.push([term]);
        afterTerm = true;
      }
    } else if (!token.quoted) {
      operand(token.negated ? query.not : query, token.text);
    }
  }
  return query;
}

/** Whether there is something to look for; `root:` only says something in a workspace. */
export function looksForSomething(query: SearchQuery, workspace: boolean): boolean {
  return [
    query.groups,
    query.tags,
    query.paths,
    query.files,
    ...(workspace ? [query.roots] : []),
  ].some((list) => list.length > 0);
}

/** Whether a query holds excluded terms and nothing to look for: it then finds nothing. */
export function onlyExcludes(input: string, workspace: boolean): boolean {
  const query = parseSearchQuery(input);
  const { terms, tags, paths, files, roots } = query.not;
  return (
    !looksForSomething(query, workspace) &&
    [terms, tags, paths, files, roots].some((list) => list.length > 0)
  );
}

/** The operator that finds the notes of a tag; a tag with a blank (from the frontmatter) is quoted. */
export function tagOperator(tag: string): string {
  return SPACE.test(tag) ? `tag:"${tag}"` : `tag:#${tag}`;
}
