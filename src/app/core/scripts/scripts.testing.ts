// A script of a fake `scripts_list`, for the specs of the scripts.
import type { ScriptInfo } from "../file/backend";
import type { ScriptReason } from "./script-reason";

/** A reason of the core; without a code of its own its text shows as it is. */
export function reason(
  code = "other",
  params: Record<string, string> = {},
  detail = "",
): ScriptReason {
  return { code, params, detail };
}

/** A reason whose text is shown as it is. */
export const otherReason = (detail: string): ScriptReason => reason("other", {}, detail);

export function script(over: Partial<ScriptInfo> = {}): ScriptInfo {
  return {
    file: ".agents/scripts/summarize.md",
    name: "summarize",
    description: "Summarize the note",
    harness: "claude",
    model: null,
    output: "show",
    outputPath: null,
    tools: ["Read"],
    inputs: [],
    triggers: [],
    prompt: "Summarize {file}.",
    frontmatter: "name: summarize\ntools: [Read]\n",
    sha256: "abc",
    valid: true,
    validation: null,
    issues: [],
    runnable: true,
    reason: null,
    blocked: null,
    grantTools: [],
    usesSelection: false,
    trust: "trusted",
    grants: [],
    watch: [],
    ignoredTriggers: [],
    triggerTrusted: false,
    triggerActive: false,
    triggerReason: null,
    ...over,
  };
}
