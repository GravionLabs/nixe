// The agent scripts of the demo vault (#792): fixed data, no agent runs in a browser. A run of a
// trusted script answers with a fixed text.
import type { ScriptInfo, ScriptRunResult } from "../../app/core/file/backend";

const SUMMARIZE_FRONT = `name: summarize
description: Summarize the open note
tools: [Read, "Bash(git log:*)"]
`;

const SUMMARIZE_PROMPT = `Summarize the note {file} in three bullet points.
Name the open tasks. Use the Git log to say what changed this week.`;

const ANSWER = `## Summary

- **Nixe** is a desktop app for a vault of Markdown notes.
- The vault is synced with Git; changes are reviewed as differences.
- The next milestone brings agent scripts.

Open tasks: write the release notes.
`;

export class DemoScripts {
  private grants: string[] | null = null;

  list(): ScriptInfo[] {
    const trusted = this.grants !== null;
    const granted = this.grants?.includes("Bash(git log:*)") ?? false;
    return [
      {
        file: ".agents/scripts/summarize.md",
        name: "summarize",
        description: "Summarize the open note",
        harness: "claude",
        model: null,
        output: "show",
        outputPath: null,
        tools: ["Read", "Bash(git log:*)"],
        inputs: [],
        triggers: [],
        prompt: SUMMARIZE_PROMPT,
        frontmatter: SUMMARIZE_FRONT,
        sha256: "0".repeat(64),
        valid: true,
        validation: null,
        runnable: granted,
        reason: granted ? null : "the tools Bash need a grant in the trust dialog",
        blocked: null,
        grantTools: ["Bash(git log:*)"],
        usesSelection: false,
        trust: trusted ? "trusted" : "untrusted",
        grants: this.grants ?? [],
      },
    ];
  }

  trust(grants: string[]): void {
    this.grants = grants;
  }

  run(): ScriptRunResult {
    const result = { changedFiles: [], outputError: null, target: "show" as const };
    const reason = this.list()[0]!.reason;
    if (this.grants === null || reason !== null)
      return { ...result, status: "refused", reason: reason ?? "not trusted", text: "" };
    return { ...result, status: "ok", reason: null, text: ANSWER };
  }
}
