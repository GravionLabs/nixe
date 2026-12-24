import type { ScriptInfo } from "../file/backend";
import { scriptReasonText, type ScriptReason } from "./script-reason";

/** The limit of triggered runs per script in 24 hours (ADR 0011 "Folder trigger"). */
export const RUNS_PER_DAY_MIN = 1;
export const RUNS_PER_DAY_MAX = 96;
export const RUNS_PER_DAY_DEFAULT = 24;

/** The limit as the core reads it: a whole number from 1 to 96; anything else is the default. */
export function sanitizeRunsPerDay(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return RUNS_PER_DAY_DEFAULT;
  return Math.min(RUNS_PER_DAY_MAX, Math.max(RUNS_PER_DAY_MIN, Math.round(value)));
}

/** Whether the folder trigger of a script runs. */
export interface TriggerState {
  state: "active" | "off" | "ineligible";
  text: string;
}

/** The state of the folder trigger of a script; null for a script without a `watch` entry. */
export function triggerState(script: ScriptInfo, enabled: boolean): TriggerState | null {
  if (script.watch.length === 0) return null;
  if (!enabled)
    return {
      state: "off",
      text: $localize`:@@scripts.trigger.state.off:Off: folder triggers are switched off in the settings`,
    };
  if (script.triggerActive)
    return { state: "active", text: $localize`:@@scripts.trigger.state.active:Active` };
  const reason = script.triggerReason
    ? scriptReasonText(script.triggerReason)
    : $localize`:@@scripts.trigger.noReason:no reason given`;
  return {
    state: "ineligible",
    text: $localize`:@@scripts.trigger.state.ineligible:Not eligible: ${reason}:reason:`,
  };
}

/** How the last triggered run of a script ended. */
export interface TriggerResult {
  state: "done" | "failed";
  /** The vault-relative input of the run. */
  file: string;
  reason: ScriptReason | null;
  /** The review branch of a run that changed notes. */
  branch: string | null;
}

export function resultText({ state, file, reason, branch }: TriggerResult): string {
  if (state === "failed") {
    const why = reason
      ? scriptReasonText(reason)
      : $localize`:@@scripts.trigger.noReason:no reason given`;
    return $localize`:@@scripts.trigger.result.failed:Failed on ${file}:file:: ${why}:reason:`;
  }
  const end =
    branch === null ? $localize`:@@scripts.trigger.result.noChange:, no note changed` : "";
  const because = reason === null ? "" : ` (${scriptReasonText(reason)})`;
  return $localize`:@@scripts.trigger.result.finished:Finished on ${file}:file:${end}:end:${because}:reason:`;
}
