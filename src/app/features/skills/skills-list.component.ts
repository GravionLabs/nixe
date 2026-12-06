import { Component, computed, inject, signal } from "@angular/core";
import { HxButton, HxInput, HxList, HxMessage, HxSkeleton } from "@gravionlabs/helix-ui";

import { filterSkills } from "../../core/skills/skills-core";
import { SkillsService } from "../../core/skills/skills.service";
import { TerminalService } from "../../core/terminal/terminal.service";
import { VaultSkillsService } from "../../core/workspace/vault-skills.service";

/** Sidebar: the skills of the vault with what each does and how it is called. */
@Component({
  selector: "app-skills",
  templateUrl: "./skills-list.component.html",
  styleUrl: "./skills-list.component.css",
  imports: [HxButton, HxInput, HxList, HxMessage, HxSkeleton],
})
export class SkillsListComponent {
  protected readonly skills = inject(SkillsService);
  protected readonly vaultSkills = inject(VaultSkillsService);
  protected readonly terminal = inject(TerminalService);
  protected readonly filter = signal("");
  protected readonly rows = computed(() => filterSkills(this.skills.skills(), this.filter()));

  constructor() {
    void this.skills.refresh();
  }

  protected openLabel(name: string): string {
    return $localize`:@@skills.open.aria:Open /${name}:name:`;
  }

  protected runLabel(name: string): string {
    return $localize`:@@skills.run.aria:Run ${name}:name:`;
  }

  protected copyLabel(name: string): string {
    return $localize`:@@skills.copy.aria:Copy the call of ${name}:name:`;
  }

  protected update(): void {
    void this.vaultSkills.update();
  }
}
