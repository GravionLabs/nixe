import { Component, computed, inject, signal } from "@angular/core";
import { HxButton, HxInput, HxList, HxListRow, HxMessage, HxSkeleton, HxTooltip } from "@gravionlabs/helix-ui";

import type { SkillInfo } from "../../core/file/backend";
import { filterSkills } from "../../core/skills/skills-core";
import { SkillsService } from "../../core/skills/skills.service";
import { TerminalService } from "../../core/terminal/terminal.service";
import { TabsService } from "../../core/tabs/tabs.service";
import { VaultSkillsService } from "../../core/workspace/vault-skills.service";

/** Sidebar: the skills of the vault with what each does and how it is called. */
@Component({
  selector: "app-skills",
  templateUrl: "./skills-list.component.html",
  styleUrl: "./skills-list.component.css",
  imports: [HxButton, HxInput, HxList, HxListRow, HxMessage, HxSkeleton, HxTooltip],
})
export class SkillsListComponent {
  protected readonly skills = inject(SkillsService);
  protected readonly vaultSkills = inject(VaultSkillsService);
  protected readonly terminal = inject(TerminalService);
  protected readonly tabs = inject(TabsService);
  protected readonly filter = signal("");
  protected readonly rows = computed(() => filterSkills(this.skills.skills(), this.filter()));

  constructor() {
    void this.skills.refresh();
  }

  /** The row of the skill that the active tab shows. */
  protected isSelected(skill: SkillInfo): boolean {
    const tab = this.tabs.activeTab();
    return tab.view() === "skill" && tab.skill() === skill.file;
  }

  protected runLabel(name: string): string {
    return $localize`:@@skills.run.aria:Run ${name}:name:`;
  }

  protected update(): void {
    void this.vaultSkills.update();
  }
}
