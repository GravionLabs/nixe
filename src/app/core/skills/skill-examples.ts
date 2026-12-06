/** A line of an example that calls the skill: `/<name>` and the arguments after it. */
export interface ExampleCall {
  /** The line as written, trimmed. */
  line: string;
  /** The arguments after the name, trimmed; empty for a bare call. */
  args: string;
}

/** A part of `EXAMPLES.md`: Markdown shown as is, or a fenced block that holds calls of the skill. */
export type ExampleSegment =
  | { kind: "markdown"; text: string }
  | { kind: "calls"; text: string; calls: ExampleCall[] };

const FENCE = /^ {0,3}(`{3,}|~{3,})/u;

/** The call in `line`: it starts with `/<name>`, then ends or goes on after white space. Else null. */
export function parseExampleCall(line: string, name: string): ExampleCall | null {
  const trimmed = line.trim();
  const call = `/${name}`;
  if (!trimmed.startsWith(call)) return null;
  const rest = trimmed.slice(call.length);
  if (rest !== "" && !/^\s/u.test(rest)) return null;
  return { line: trimmed, args: rest.trim() };
}

/**
 * Splits the Markdown of an `EXAMPLES.md` at the fenced blocks with a call of the skill `name`
 * (a line `/<name>` plus optional arguments). Every other text, other fenced blocks included,
 * stays in a Markdown segment; a block of another skill or without `/` gets no calls.
 */
export function parseExamples(markdown: string, name: string): ExampleSegment[] {
  const lines = markdown.replace(/\r\n?/gu, "\n").split("\n");
  const segments: ExampleSegment[] = [];
  let pending: string[] = [];
  const flush = (): void => {
    if (pending.some((l) => l.trim() !== ""))
      segments.push({ kind: "markdown", text: pending.join("\n") });
    pending = [];
  };

  let i = 0;
  while (i < lines.length) {
    const open = FENCE.exec(lines[i]);
    if (!open) {
      pending.push(lines[i++]);
      continue;
    }
    const marker = open[1];
    let end = i + 1;
    while (end < lines.length) {
      const close = FENCE.exec(lines[end]);
      if (
        close &&
        close[1][0] === marker[0] &&
        close[1].length >= marker.length &&
        lines[end].trim() === close[1]
      )
        break;
      end++;
    }
    // An unclosed fence runs to the end of the text, as in Markdown.
    const block = lines.slice(i, Math.min(end + 1, lines.length));
    const calls = lines
      .slice(i + 1, end)
      .map((l) => parseExampleCall(l, name))
      .filter((c): c is ExampleCall => c !== null);
    if (calls.length > 0) {
      flush();
      segments.push({ kind: "calls", text: block.join("\n"), calls });
    } else {
      pending.push(...block);
    }
    i = end + 1;
  }
  flush();
  return segments;
}

/** An example segment with its rendered HTML (sanitized by the `MarkdownService`). */
export interface ExamplePart {
  html: string;
  calls: ExampleCall[];
}

/** The examples of a skill: the parts, or why they are not there; null while not read. */
export type ExamplesState = { parts: ExamplePart[] } | { error: string } | null;

/** The error of an examples state, or null. */
export function errorOf(state: ExamplesState): string | null {
  return state !== null && "error" in state ? state.error : null;
}

/** The parts of an examples state; none while it is not read or failed. */
export function partsOf(state: ExamplesState): ExamplePart[] {
  return state !== null && "parts" in state ? state.parts : [];
}

/**
 * Reads and renders the `EXAMPLES.md` of a skill: `read` gives its text, `render` turns a segment
 * into HTML. A failing read gives the `error` state with `describe` of the cause.
 */
export async function readExamplesState(
  name: string,
  read: () => Promise<string | null>,
  render: (markdown: string) => string,
  describe: (err: unknown) => string,
): Promise<ExamplesState> {
  try {
    const text = (await read()) ?? "";
    return {
      parts: parseExamples(text, name).map((segment) => ({
        html: render(segment.text),
        calls: segment.kind === "calls" ? segment.calls : [],
      })),
    };
  } catch (err) {
    return { error: describe(err) };
  }
}
