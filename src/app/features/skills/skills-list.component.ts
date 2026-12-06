import { Component, computed, effect, inject, signal, untracked } from "@angular/core";
import { HxButton, HxInput, HxList, HxMessage, HxSkeleton } from "@gravionlabs/helix-ui";

import { commandErrorMessage } from "../../core/i18n/command-error";
import { MarkdownService } from "../../core/markdown/markdown.service";
import {
  errorOf,
  partsOf,
  readExamplesState,
  type ExamplesState,
} from "../../core/skills/skill-examples";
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
  imports: [HxButton, HxInput, HxList, HxMessage, HxSkeleton],
})
export class SkillsListComponent {
  protected readonly skills = inject(SkillsService);
  protected readonly vaultSkills = inject(VaultSkillsService);
  protected readonly terminal = inject(TerminalService);
  protected readonly tabs = inject(TabsService);
  protected readonly filter = signal("");
  protected readonly rows = computed(() => filterSkills(this.skills.skills(), this.filter()));

  private readonly markdown = inject(MarkdownService);
  /** The `SKILL.md` files of the expanded rows. */
  protected readonly expanded = signal<ReadonlySet<string>>(new Set());
  /** The examples read for an expanded row, by `SKILL.md` file. */
  protected readonly examples = signal<Readonly<Record<string, ExamplesState>>>({});

  constructor() {
    void this.skills.refresh();
    // Reads the examples of every expanded row, and again when a file under the skill folders changes.
    effect(() => {
      const open = this.expanded();
      this.skills.revision();
      const skills = this.skills.skills();
      untracked(() => {
        for (const skill of skills) {
          if (open.has(skill.file) && skill.examples !== null) void this.load(skill);
        }
      });
    });
  }

  protected toggle(skill: SkillInfo): void {
    const next = new Set(this.expanded());
    if (!next.delete(skill.file)) next.add(skill.file);
    this.expanded.set(next);
  }

  private async load(skill: SkillInfo): Promise<void> {
    const base = this.skills.vaultRoot();
    const state = await readExamplesState(
      skill.name,
      () => this.skills.readExamples(skill),
      (text) =>
        this.markdown.render(text, {
          filePath: base === null || skill.examples === null ? null : `${base}/${skill.examples}`,
          wikiRoot: null,
          math: false,
        }),
      commandErrorMessage,
    );
    if (this.expanded().has(skill.file)) this.examples.update((all) => ({ ...all, [skill.file]: state }));
  }

  protected examplesOf(skill: SkillInfo): ExamplesState {
    return this.examples()[skill.file] ?? null;
  }

  protected readonly errorOf = errorOf;
  protected readonly partsOf = partsOf;

  protected exampleLabel(name: string): string {
    return $localize`:@@skills.examples.aria:Examples of ${name}:name:`;
  }

  protected copyExampleLabel(line: string): string {
    return $localize`:@@skills.example.copy.aria:Copy ${line}:line:`;
  }

  protected runExampleLabel(line: string): string {
    return $localize`:@@skills.example.run.aria:Run ${line}:line:`;
  }

  protected detailLabel(name: string): string {
    return $localize`:@@skills.detail.aria:Show /${name}:name: in a tab`;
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
