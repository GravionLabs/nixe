import { Component, computed, inject, signal } from "@angular/core";
import { HxButton, HxDialog, HxField, HxInput, HxMessage, HxSelect } from "@gravionlabs/helix-ui";

import { SettingsService } from "../../core/settings/settings.service";
import { SkillsService } from "../../core/skills/skills.service";

/**
 * Asks the arguments of a skill before it runs (#1123): the agent of the settings, changeable for this
 * run only, and one text field. *Run* opens a terminal tab with the agent and the call of the skill.
 */
@Component({
  selector: "app-skill-run-dialog",
  templateUrl: "./skill-run-dialog.component.html",
  styleUrl: "./skill-run-dialog.component.css",
  imports: [HxButton, HxDialog, HxField, HxInput, HxMessage, HxSelect],
})
export class SkillRunDialogComponent {
  protected readonly skills = inject(SkillsService);
  private readonly settings = inject(SettingsService);
  protected readonly skill = this.skills.runRequest()!;
  /** The agent of this run; the setting is not changed. */
  protected readonly agent = signal(this.settings.skillAgent());
  protected readonly args = signal(this.skills.runArgs());
  protected readonly error = signal("");
  protected readonly running = signal(false);
  protected readonly header = $localize`:@@skills.run.header:Run /${this.skill.name}:name:`;

  protected readonly agentOptions = computed(() => {
    const agents = this.skills.agents();
    const options = agents.map((a) => ({ value: a.id, label: a.label }));
    // The stored agent stays visible while the table is read or lacks it; the core decides.
    if (!agents.some((a) => a.id === this.agent()))
      options.unshift({ value: this.agent(), label: this.agent() });
    return options;
  });

  /** The install hint of the chosen agent while it is not on the `PATH`. */
  protected readonly missing = computed(() => {
    const agent = this.skills.agents().find((a) => a.id === this.agent());
    return agent && !agent.available ? agent.installHint : "";
  });

  protected setAgent(value: string): void {
    this.agent.set(value);
    this.error.set("");
  }

  protected cancel(): void {
    this.skills.runRequest.set(null);
  }

  protected async submit(event: Event): Promise<void> {
    event.preventDefault();
    if (this.running()) return;
    this.running.set(true);
    this.error.set("");
    try {
      const error = await this.skills.run(this.skill, this.args(), this.agent());
      if (error !== null) this.error.set(error);
    } finally {
      this.running.set(false);
    }
  }
}
