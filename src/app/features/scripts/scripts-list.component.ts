import { Component, computed, inject } from "@angular/core";
import { HxButton, HxList, HxMessage, HxSkeleton, HxTooltip } from "@gravionlabs/helix-ui";

import type { ScriptInfo } from "../../core/file/backend";
import { ScriptTriggersService } from "../../core/scripts/script-triggers.service";
import { triggerSummary } from "../../core/scripts/scripts-core";
import { ScriptsService } from "../../core/scripts/scripts.service";
import { SettingsService } from "../../core/settings/settings.service";
import type { TriggerResult, TriggerState } from "../../core/scripts/triggers-core";
import { scriptReasonText } from "../../core/scripts/script-reason";
import { resultText, triggerState } from "../../core/scripts/triggers-core";

const trustLabel = (trust: ScriptInfo["trust"]): string => {
  switch (trust) {
    case "trusted":
      return $localize`:@@scripts.trust.state.trusted:Trusted`;
    case "untrusted":
      return $localize`:@@scripts.trust.state.untrusted:Not trusted`;
    case "changed":
      return $localize`:@@scripts.trust.state.changed:Changed since trusted`;
  }
};

/** One row of the Scripts view. */
export interface ScriptRow {
  file: string;
  name: string;
  description: string | null;
  /** Null for an invalid script, whose output cannot be read. */
  output: string | null;
  triggers: string | null;
  /** Whether the folder trigger runs; null without a `watch` entry. */
  folderTrigger: TriggerState | null;
  /** The last triggered run since Nixe started. */
  lastRun: { text: string; failed: boolean; branch: string | null } | null;
  trust: string;
  /** The accessible names of the buttons of the row. */
  runLabel: string;
  editLabel: string;
  reviewLabel: string;
  /** The validation message of an invalid script, else why it cannot run. */
  reason: string | null;
  /** Nothing the user can grant would let it run (ADR 0011 "Harness refused"). */
  blocked: boolean;
}

export function scriptRow(
  script: ScriptInfo,
  triggersEnabled: boolean,
  last: TriggerResult | null,
): ScriptRow {
  const why = script.validation ?? (script.runnable ? null : script.reason);
  return {
    file: script.file,
    name: script.name,
    description: script.description,
    output:
      script.output === null
        ? null
        : script.outputPath === null
          ? script.output
          : `${script.output} → ${script.outputPath}`,
    triggers: triggerSummary(script.triggers),
    folderTrigger: triggerState(script, triggersEnabled),
    lastRun:
      last === null
        ? null
        : { text: resultText(last), failed: last.state === "failed", branch: last.branch },
    trust: trustLabel(script.trust),
    runLabel: $localize`:@@scripts.row.run.label:Run ${script.name}:name:`,
    editLabel: $localize`:@@scripts.row.edit.label:Edit ${script.name}:name:`,
    reviewLabel: $localize`:@@scripts.row.review.label:Review the changes of ${script.name}:name:`,
    reason: why === null ? null : scriptReasonText(why),
    blocked: script.blocked !== null,
  };
}

/** Sidebar: the agent scripts of the vault with their state, to run and to edit them. */
@Component({
  selector: "app-scripts",
  templateUrl: "./scripts-list.component.html",
  styleUrl: "./scripts-list.component.css",
  imports: [HxButton, HxList, HxMessage, HxSkeleton, HxTooltip],
})
export class ScriptsListComponent {
  protected readonly scripts = inject(ScriptsService);
  protected readonly triggers = inject(ScriptTriggersService);
  private readonly settings = inject(SettingsService);
  protected readonly rows = computed(() => {
    const enabled = this.settings.scriptTriggersEnabled();
    return this.scripts
      .scripts()
      .map((script) => scriptRow(script, enabled, this.triggers.lastResult(script.file)));
  });

  constructor() {
    // A program that was installed since the list was read makes a script runnable.
    void this.scripts.refresh();
  }
}
