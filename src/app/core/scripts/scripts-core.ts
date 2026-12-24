import { stringify } from "yaml";

import type { ScriptInfo } from "../file/backend";
import { scriptReasonText } from "./script-reason";

/** The folder of the scripts, relative to the vault root (ADR 0011 "Storage"). */
export const SCRIPTS_FOLDER = ".agents/scripts";

/** The rule of the runner for the name of a script, as the message says it. */
export const nameRule = (): string =>
  $localize`:@@scripts.nameRule:lowercase letters, digits and \`-\`, not starting with \`-\`, at most 64`;

export function isScriptName(name: string): boolean {
  return /^[a-z0-9][a-z0-9-]{0,63}$/.test(name);
}

/** The vault-relative file of the script `name`. */
export function scriptFile(name: string): string {
  return `${SCRIPTS_FOLDER}/${name}.md`;
}

/** What a new script is written from. */
export type ScriptTemplate = "empty" | "mind-map";

/** The content of a new empty script. */
export function scriptTemplate(name: string): string {
  // Quoted where YAML would read the name as a number or a boolean.
  const written = stringify({ name }).trimEnd();
  return `---
${written}
description: Describe what the script does
harness: claude
tools: [Read]
output:
  target: show
---
Read the note {file} and describe here what the agent shall do with it.
`;
}

/** The vault-relative path of the note `path` when it is a script of the vault; else null. */
export function scriptOfPath(vault: string | null, path: string | null): string | null {
  if (vault === null || path === null || !path.startsWith(`${vault}/`)) return null;
  const file = path.slice(vault.length + 1);
  const name = file.startsWith(`${SCRIPTS_FOLDER}/`) ? file.slice(SCRIPTS_FOLDER.length + 1) : "";
  return name.endsWith(".md") && !name.includes("/") ? file : null;
}

/** One entry of `triggers` in a few words (ADR 0011 "Folder trigger"). */
export function triggerLabel(trigger: unknown): string {
  if (typeof trigger === "object" && trigger !== null) {
    const entry = trigger as Record<string, unknown>;
    const watch = entry["watch"];
    if (typeof watch === "string")
      return $localize`:@@scripts.trigger.watch:watch: ${watch}:folder:`;
    // Nixe runs no schedule; poimen does.
    if ("schedule" in entry) return $localize`:@@scripts.trigger.schedule:schedule: runs in poimen`;
  }
  const unknown = JSON.stringify(trigger);
  return $localize`:@@scripts.trigger.unknown:unknown: ${unknown}:trigger:`;
}

/** The triggers of a script, each kind of text once; null without one. */
export function triggerSummary(triggers: unknown): string | null {
  if (!Array.isArray(triggers) || triggers.length === 0) return null;
  return [...new Set(triggers.map(triggerLabel))].join(", ");
}

/** True for a changed path that can change the list of scripts. */
export function touchesScripts(path: string): boolean {
  return path === ".agents" || path === SCRIPTS_FOLDER || path.startsWith(`${SCRIPTS_FOLDER}/`);
}

/** Why a script cannot start as it is; null when it can, or when trusting it would let it. */
export function startRefusal(script: ScriptInfo): string | null {
  if (script.blocked !== null) return scriptReasonText(script.blocked);
  if (script.trust !== "trusted" || script.runnable || script.reason === null) return null;
  return scriptReasonText(script.reason);
}

/** A trusted script without all grants: the trust dialog can give them. */
export function missesGrants(script: ScriptInfo): boolean {
  return (
    script.trust === "trusted" &&
    script.blocked === null &&
    script.grantTools.some((t) => !script.grants.includes(t))
  );
}

/** The second text of the palette row and the tooltip: why it cannot run, else the description. */
export function scriptDetail(script: ScriptInfo): string | undefined {
  return startRefusal(script) ?? script.description ?? undefined;
}

/** Offsets and text of the selection of an editor. */
export interface Selection {
  start: number;
  end: number;
  text: string;
}

/** The only place `part` stands in `text`; -1 when it is not there or more than once. */
function onlyIndex(text: string, part: string): number {
  const at = text.indexOf(part);
  return at >= 0 && text.indexOf(part, at + 1) < 0 ? at : -1;
}

/**
 * Where the selection of `before` stands in `now`, when its text is unchanged; null when it was
 * changed or cannot be told from another place with the same text. Text typed elsewhere may have
 * moved it.
 */
export function findSelection(before: string, selection: Selection, now: string): number | null {
  const { start, end, text } = selection;
  if (text === "") return null;
  if (now === before) return start;
  // The same text stood once at the start and stands once now.
  if (onlyIndex(before, text) === start) {
    const at = onlyIndex(now, text);
    if (at >= 0) return at;
  }
  // Else it counts only when everything before it, or everything from it on, is as it was.
  if (now.slice(0, end) === before.slice(0, end)) return start;
  const tail = before.slice(start);
  if (now.endsWith(tail)) return now.length - tail.length;
  return null;
}

/** `now` with the selection replaced by `replacement`; null when the selection changed. */
export function replaceSelection(
  before: string,
  selection: Selection,
  now: string,
  replacement: string,
): string | null {
  const at = findSelection(before, selection, now);
  if (at === null) return null;
  return now.slice(0, at) + replacement + now.slice(at + selection.text.length);
}
