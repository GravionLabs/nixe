// The agent scripts of the demo vault (#792): fixed data, no agent runs in a browser. A run of a
// trusted script answers with a fixed text.
import type { OfferedFile, ScriptInfo, ScriptRunResult } from "../../app/core/file/backend";

const SUMMARIZE_FRONT = `name: summarize
description: Summarize the open note
tools: [Read, "Bash(git log:*)"]
`;

const SUMMARIZE_PROMPT = `Summarize the note {file} in three bullet points.
Name the open tasks. Use the Git log to say what changed this week.`;

const TRIAGE_FRONT = `name: triage-inbox
description: File what arrives in the inbox
tools: [Read, Edit]
output: { target: append, path: Triage.md }
triggers:
  - watch: Inbox
`;

const TRIAGE_PROMPT = "Read {file} and add one line that says where it belongs.";

const WEEKLY_FRONT = `name: weekly-review
description: Look back at the week
tools: Read
triggers:
  - schedule: "0 8 * * 1"
    timezone: Europe/Berlin
`;

const WEEKLY_PROMPT = "Read the daily notes of the week and name what is open.";

const ANSWER = `## Summary

- **Nixe** is a desktop app for a vault of Markdown notes.
- The vault is synced with Git; changes are reviewed as differences.
- The next milestone brings agent scripts.

Open tasks: write the release notes.
`;

/** The files of the scripts, for the demo vault: *Edit* opens them. */
export const SCRIPT_FILES: Record<string, string> = {
  ".agents/scripts/summarize.md": `---\n${SUMMARIZE_FRONT}---\n${SUMMARIZE_PROMPT}\n`,
  ".agents/scripts/triage-inbox.md": `---\n${TRIAGE_FRONT}---\n${TRIAGE_PROMPT}\n`,
  ".agents/scripts/weekly-review.md": `---\n${WEEKLY_FRONT}---\n${WEEKLY_PROMPT}\n`,
};

const WEEKLY_ERROR = "must be an array of tool names";

const NOT_TRIGGERED = {
  watch: [],
  ignoredTriggers: [],
  triggerTrusted: false,
  triggerActive: false,
  triggerReason: null,
};

const TRIAGE = ".agents/scripts/triage-inbox.md";
const CLOSED = "it arrived while Nixe was closed";

export class DemoScripts {
  private grants: string[] | null = null;
  private triggerTrusted = false;
  private waiting: OfferedFile[] = [];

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
        issues: [],
        runnable: granted,
        reason: granted ? null : "the tools Bash need a grant in the trust dialog",
        blocked: null,
        grantTools: ["Bash(git log:*)"],
        usesSelection: false,
        trust: trusted ? "trusted" : "untrusted",
        grants: this.grants ?? [],
        ...NOT_TRIGGERED,
      },
      {
        file: ".agents/scripts/triage-inbox.md",
        name: "triage-inbox",
        description: "File what arrives in the inbox",
        harness: "claude",
        model: null,
        output: "append",
        outputPath: "Triage.md",
        tools: ["Read", "Edit"],
        inputs: [],
        triggers: [{ watch: "Inbox" }],
        prompt: TRIAGE_PROMPT,
        frontmatter: TRIAGE_FRONT,
        sha256: "1".repeat(64),
        valid: true,
        validation: null,
        issues: [],
        runnable: true,
        reason: null,
        blocked: null,
        grantTools: [],
        usesSelection: false,
        trust: this.triggerTrusted ? "trusted" : "changed",
        grants: [],
        watch: ["Inbox"],
        ignoredTriggers: [],
        triggerTrusted: this.triggerTrusted,
        triggerActive: this.triggerTrusted,
        triggerReason: this.triggerTrusted
          ? null
          : "the script changed since it was trusted: trust it again",
      },
      {
        file: ".agents/scripts/weekly-review.md",
        name: "weekly-review",
        description: null,
        harness: "claude",
        model: null,
        output: null,
        outputPath: null,
        tools: [],
        inputs: [],
        triggers: [],
        prompt: "",
        frontmatter: WEEKLY_FRONT,
        sha256: "2".repeat(64),
        valid: false,
        validation: `invalid: tools: ${WEEKLY_ERROR}`,
        issues: [{ key: "tools", reason: WEEKLY_ERROR }],
        runnable: false,
        reason: `invalid: tools: ${WEEKLY_ERROR}`,
        blocked: `invalid: tools: ${WEEKLY_ERROR}`,
        grantTools: [],
        usesSelection: false,
        trust: "untrusted",
        grants: [],
        ...NOT_TRIGGERED,
      },
    ];
  }

  /**
   * Trusts a script. With the trigger statement the demo offers two files of the inbox, as if they
   * had arrived while the app was closed; true when it did.
   */
  trust(file: string, grants: string[], trigger: boolean): boolean {
    if (file !== TRIAGE) {
      this.grants = grants;
      return false;
    }
    this.triggerTrusted = trigger;
    this.waiting = ["Inbox/Meeting notes.md", "Inbox/Reading list.md"].map((arrived) => ({
      script: TRIAGE,
      file: arrived,
      reason: CLOSED,
    }));
    return trigger;
  }

  offered(): OfferedFile[] {
    return [...this.waiting];
  }

  runOffered(script: string, file: string): void {
    this.waiting = this.waiting.filter((o) => o.script !== script || o.file !== file);
  }

  run(file: string): ScriptRunResult {
    if (file === TRIAGE)
      return {
        changedFiles: [],
        outputError: null,
        target: "append",
        status: "ok",
        reason: null,
        text: "",
      };
    const result = { changedFiles: [], outputError: null, target: "show" as const };
    const reason = this.list()[0]!.reason;
    if (this.grants === null || reason !== null)
      return { ...result, status: "refused", reason: reason ?? "not trusted", text: "" };
    return { ...result, status: "ok", reason: null, text: ANSWER };
  }
}
