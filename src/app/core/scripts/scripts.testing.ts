// A script of a fake `scripts_list`, for the specs of the scripts.
import type { ScriptInfo } from "../file/backend";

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
