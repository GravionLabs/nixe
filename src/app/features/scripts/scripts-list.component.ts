import { Component, computed, inject } from "@angular/core";
import { HxButton, HxList, HxMessage, HxSkeleton, HxTooltip } from "@gravionlabs/helix-ui";

import type { ScriptInfo } from "../../core/file/backend";
import { triggerSummary } from "../../core/scripts/scripts-core";
import { ScriptsService } from "../../core/scripts/scripts.service";

const TRUST: Record<ScriptInfo["trust"], string> = {
  trusted: "Trusted",
  untrusted: "Not trusted",
  changed: "Changed since trusted",
};

/** One row of the Scripts view. */
export interface ScriptRow {
  file: string;
  name: string;
  description: string | null;
  /** Null for an invalid script, whose output cannot be read. */
  output: string | null;
  triggers: string | null;
  trust: string;
  /** The validation message of an invalid script, else why it cannot run. */
  reason: string | null;
  /** Nothing the user can grant would let it run (ADR 0011 "Harness refused"). */
  blocked: boolean;
}

export function scriptRow(script: ScriptInfo): ScriptRow {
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
    trust: TRUST[script.trust],
    reason: script.validation ?? (script.runnable ? null : script.reason),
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
  protected readonly rows = computed(() => this.scripts.scripts().map(scriptRow));

  constructor() {
    // A program that was installed since the list was read makes a script runnable.
    void this.scripts.refresh();
  }
}
