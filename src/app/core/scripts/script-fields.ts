// The frontmatter keys of an agent script that the properties panel edits with a field of their own
// (#298): what each field shows and what it writes. The format is the one of the runner.
import type { ScriptIssue, ScriptTarget } from "../file/backend";
import type { PropertyEdit } from "../markdown/frontmatter-edit";

export const SCRIPT_KEYS = ["harness", "model", "output", "tools", "inputs", "triggers"] as const;
export type ScriptKey = (typeof SCRIPT_KEYS)[number];

export function isScriptKey(key: string): key is ScriptKey {
  return (SCRIPT_KEYS as readonly string[]).includes(key);
}

/** The harness of a script without `harness`. */
export const DEFAULT_HARNESS = "claude";
/** The harnesses the runner knows by itself. */
export const HARNESSES: readonly string[] = [DEFAULT_HARNESS, "copilot"];
export const TARGETS: readonly ScriptTarget[] = ["show", "file", "append", "replace"];

/** True for the targets that write to `output.path`. */
export function needsPath(target: string): boolean {
  return target === "file" || target === "append";
}

export function asMapping(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

/** The key of the frontmatter a problem belongs to: `output.path` and `tools[0]` name theirs. */
export function issueRoot(key: string): string {
  return key.split(/[.[]/)[0]!;
}

/** The output with another target; the path goes where the target has none, other keys stay. */
export function withTarget(output: unknown, target: string): PropertyEdit {
  const { path, ...rest } = asMapping(output) ?? {};
  const keep = needsPath(target) && path !== undefined ? { path } : {};
  return { kind: "set", key: "output", value: { ...rest, target, ...keep } };
}

/** The output with another path; an empty one is removed. */
export function withPath(output: unknown, path: string): PropertyEdit {
  const { path: _old, ...rest } = asMapping(output) ?? {};
  return { kind: "set", key: "output", value: path ? { ...rest, path } : rest };
}

/** The problems split into those a field shows, by key, and those shown above the panel. */
export function placeIssues(
  issues: readonly ScriptIssue[],
  fields: readonly string[],
): { at: Map<string, string[]>; above: string[] } {
  const at = new Map<string, string[]>();
  const above: string[] = [];
  for (const issue of issues) {
    const root = issueRoot(issue.key);
    const text = `${issue.key}: ${issue.reason}`;
    if (fields.includes(root)) at.set(root, [...(at.get(root) ?? []), text]);
    else above.push(text);
  }
  return { at, above };
}
