/**
 * Why a script or a trigger does not run (#1852): the core sends `{ code, params, detail, cause }`
 * (`src-tauri/src/scripts/reason.rs`), and this file turns the code into a message of the language
 * of the app. `detail` is the English text of the core: it shows for a code the app does not know.
 */

/** The codes of `src-tauri/src/scripts/reason.rs`. A spec fails when one has no message. */
export const SCRIPT_REASON_CODES = [
  "invalid",
  "harness-copilot",
  "program-missing",
  "tools-need-grant",
  "watch-root",
  "watch-not-relative",
  "watch-outside",
  "watch-pattern",
  "schedule-ignored",
  "watch-not-text",
  "trigger-ignored",
  "output-replace",
  "uses-selection",
  "input-required",
  "output-show",
  "no-git",
  "no-prefix",
  "triggers-off",
  "not-trusted",
  "trust-changed",
  "trigger-not-trusted",
  "file-not-trusted",
  "file-changed",
  "changed-since-trusted",
  "already-running",
  "not-vault-file",
  "file-gone",
  "no-repository",
  "no-commit",
  "worktree-failed",
  "input-commit-failed",
  "run-commit-failed",
  "run-failed",
  "run-ended",
  "not-committed",
  "arrived-closed",
  "switched-on",
  "changed-during-run",
  "daily-limit",
  "vault-busy",
  "other",
] as const;

export type ScriptReasonCode = (typeof SCRIPT_REASON_CODES)[number];

export interface ScriptReason {
  /** A code of `SCRIPT_REASON_CODES`; a newer core may send one the app does not know. */
  code: string;
  params: Record<string, string>;
  /** The English text of the core. */
  detail: string;
  /** The reason inside this one (`run-failed`). */
  cause?: ScriptReason;
}

/** One message per code; the type makes a missing code a compile error. */
const MESSAGES: Record<ScriptReasonCode, (reason: ScriptReason) => string> = {
  // The problems of an invalid file are texts of the runner library and stay English.
  invalid: (r) => $localize`:@@scripts.reason.invalid:invalid: ${r.params["errors"] ?? ""}:errors:`,
  "harness-copilot": () =>
    $localize`:@@scripts.reason.harnessCopilot:the harness "copilot" does not run scripts in Nixe: Copilot CLI reads .github/copilot/settings.json of the repository and has no flag to skip it`,
  "program-missing": (r) =>
    $localize`:@@scripts.reason.programMissing:${r.params["program"] ?? ""}:program: was not found: install it and sign in`,
  "tools-need-grant": (r) =>
    $localize`:@@scripts.reason.toolsNeedGrant:the tools ${r.params["tools"] ?? ""}:tools: need a grant in the trust dialog`,
  "watch-root": (r) =>
    $localize`:@@scripts.reason.watchRoot:watch "${r.params["entry"] ?? ""}:entry:": name a folder of the vault, not the vault root`,
  "watch-not-relative": (r) =>
    $localize`:@@scripts.reason.watchNotRelative:watch "${r.params["entry"] ?? ""}:entry:": must be relative to the vault root`,
  "watch-outside": (r) =>
    $localize`:@@scripts.reason.watchOutside:watch "${r.params["entry"] ?? ""}:entry:": must stay inside the vault`,
  "watch-pattern": (r) =>
    $localize`:@@scripts.reason.watchPattern:watch "${r.params["entry"] ?? ""}:entry:" is not a valid pattern: ${r.params["error"] ?? ""}:error:`,
  "schedule-ignored": (r) =>
    $localize`:@@scripts.reason.scheduleIgnored:schedule ${r.params["value"] ?? ""}:value:: schedules run in poimen, not in Nixe`,
  "watch-not-text": (r) =>
    $localize`:@@scripts.reason.watchNotText:watch ${r.params["value"] ?? ""}:value:: must be a folder or a glob`,
  "trigger-ignored": (r) =>
    $localize`:@@scripts.reason.triggerIgnored:${r.params["value"] ?? ""}:value:: Nixe knows only watch entries`,
  "output-replace": () =>
    $localize`:@@scripts.reason.outputReplace:the output replace needs a selection, which a triggered run does not have`,
  "uses-selection": () =>
    // `{selection}` is the placeholder of the script, written as it stands there.
    $localize`:@@scripts.reason.usesSelection:it uses ${"{selection}"}:placeholder:, which a triggered run does not have`,
  "input-required": (r) =>
    $localize`:@@scripts.reason.inputRequired:the input ${r.params["input"] ?? ""}:input: is required and has no default, and nobody can give it to a triggered run`,
  "output-show": () =>
    $localize`:@@scripts.reason.outputShow:the output show without Edit or Write: the result of a triggered run would reach nobody`,
  "no-git": () =>
    $localize`:@@scripts.reason.noGit:the vault is no Git repository, so there is no review branch to run on`,
  "no-prefix": () =>
    $localize`:@@scripts.reason.noPrefix:the review branch prefix is empty in the settings`,
  "triggers-off": () =>
    $localize`:@@scripts.reason.triggersOff:folder triggers are switched off in the settings`,
  "not-trusted": () => $localize`:@@scripts.reason.notTrusted:the script is not trusted`,
  "trust-changed": () =>
    $localize`:@@scripts.reason.trustChanged:the script changed since it was trusted: trust it again`,
  "trigger-not-trusted": () =>
    $localize`:@@scripts.reason.triggerNotTrusted:trusted without the trigger: trust it again with the statement that it runs when files arrive`,
  "file-not-trusted": (r) =>
    $localize`:@@scripts.reason.fileNotTrusted:${r.params["file"] ?? ""}:file: is not trusted`,
  "file-changed": (r) =>
    $localize`:@@scripts.reason.fileChanged:${r.params["file"] ?? ""}:file: changed since it was trusted: trust it again`,
  "changed-since-trusted": (r) =>
    $localize`:@@scripts.reason.changedSinceTrusted:${r.params["file"] ?? ""}:file: changed since it was trusted`,
  "already-running": () =>
    $localize`:@@scripts.reason.alreadyRunning:a run of this script is already running`,
  "not-vault-file": (r) =>
    $localize`:@@scripts.reason.notVaultFile:${r.params["file"] ?? ""}:file:: not a file of the vault`,
  "file-gone": (r) => $localize`:@@scripts.reason.fileGone:${r.params["file"] ?? ""}:file: is gone`,
  "no-repository": (r) =>
    $localize`:@@scripts.reason.noRepository:the vault is no Git repository: ${r.params["error"] ?? ""}:error:`,
  "no-commit": (r) =>
    $localize`:@@scripts.reason.noCommit:the vault has no commit: ${r.params["error"] ?? ""}:error:`,
  "worktree-failed": (r) =>
    $localize`:@@scripts.reason.worktreeFailed:the worktree of the run could not be made: ${r.params["error"] ?? ""}:error:`,
  "input-commit-failed": (r) =>
    $localize`:@@scripts.reason.inputCommitFailed:the input commit failed: ${r.params["error"] ?? ""}:error:`,
  "run-commit-failed": (r) =>
    $localize`:@@scripts.reason.runCommitFailed:the commit of the run failed: ${r.params["error"] ?? ""}:error:`,
  "run-failed": (r) => {
    const why = r.cause ? scriptReasonText(r.cause) : r.detail;
    return $localize`:@@scripts.reason.runFailed:the run failed: ${why}:reason:`;
  },
  "run-ended": (r) =>
    $localize`:@@scripts.reason.runEnded:the run ended ${r.params["status"] ?? ""}:status:`,
  "not-committed": (r) =>
    $localize`:@@scripts.reason.notCommitted:files that are no notes were not committed: ${r.params["files"] ?? ""}:files:`,
  "arrived-closed": () =>
    $localize`:@@scripts.reason.arrivedClosed:it arrived while Nixe was closed`,
  "switched-on": () =>
    $localize`:@@scripts.reason.switchedOn:it was found when folder triggers were switched on`,
  "changed-during-run": () =>
    $localize`:@@scripts.reason.changedDuringRun:it changed while the script ran`,
  "daily-limit": (r) =>
    $localize`:@@scripts.reason.dailyLimit:the script reached its limit of ${r.params["limit"] ?? ""}:limit: triggered runs in 24 hours`,
  "vault-busy": () =>
    $localize`:Error of a Git action (save, sync, undo) that waited too long for another one of the same vault@@error.vaultBusy:Another Git action of the vault is still running. Try again in a moment.`,
  // A text of the runner library, of Git or of the file system.
  other: (r) => r.detail,
};

/** The reason in the language of the app; an unknown code shows the English text of the core. */
export function scriptReasonText(reason: ScriptReason): string {
  return Object.hasOwn(MESSAGES, reason.code)
    ? MESSAGES[reason.code as ScriptReasonCode](reason)
    : reason.detail;
}
