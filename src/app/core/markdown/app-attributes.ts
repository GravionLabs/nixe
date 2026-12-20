/**
 * Tells the `data-*` attributes of the renderer from those written in a note. While a note is
 * rendered for the app, the renderer writes its own ones under a mark that is new for every render,
 * so no note can know it; the sanitizer keeps only these, under their plain names.
 */
import type { MarkdownIt, Token } from "markdown-it";

let mark = "";

/** The name the renderer writes `data-<name>` with. Plain outside {@link withMark}. */
export function appData(name: string): string {
  return `data-${mark}${name}`;
}

/** Runs `render` with a new mark; `prefix` is what the names of the renderer's attributes start with. */
export function withMark<T>(render: (prefix: string) => T): T {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  mark = `nx-${Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("")}-`;
  try {
    return render(appData(""));
  } finally {
    mark = "";
  }
}

function markTokens(tokens: Token[]): void {
  for (const token of tokens) {
    for (const attr of token.attrs ?? []) {
      if (attr[0].startsWith("data-")) attr[0] = appData(attr[0].slice("data-".length));
    }
    if (token.children) markTokens(token.children);
  }
}

/** Marks the `data-*` attributes of the tokens. Used after every plugin that sets one. */
export function appDataPlugin(md: MarkdownIt): void {
  md.core.ruler.push("app_data", (state) => markTokens(state.tokens));
}
