import type { ScriptInfo, ScriptRunResult } from "../file/backend";
import type { Tab } from "../tabs/tabs.service";
import type { Selection } from "./scripts-core";

/** The result panel: what a run ended with, or why it did not start. */
export interface ScriptOutcome {
  /** The script, by name and file. */
  name: string;
  file: string;
  status: ScriptRunResult["status"];
  reason: string | null;
  text: string;
  /** Why an answer that was meant for the note shows here. */
  note: string | null;
  /** The script misses grants: the panel offers the trust dialog again. */
  review: boolean;
}

/** What the user trusts a script with. */
export interface TrustAnswer {
  /** The granted tool entries. */
  grants: string[];
  /** The dialog showed that the script then runs when files arrive (the folder trigger). */
  trigger: boolean;
}

/** A question of the start of a run that a dialog answers; null cancels. */
export interface ScriptRequest<T> {
  script: ScriptInfo;
  answer(value: T | null): void;
}

export interface Run {
  readonly id: number;
  readonly vault: string;
  readonly file: string;
  readonly name: string;
}

/** The note a run was started on. */
export interface Context {
  tab: Tab;
  /** Absolute path of the note; null without one. */
  path: string | null;
  /** The text of the note when the run started, with LF line ends like the editor. */
  text: string;
  selection: Selection | null;
}
