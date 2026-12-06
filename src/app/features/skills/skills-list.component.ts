import { Component, computed, effect, inject, signal, untracked } from "@angular/core";
import { HxButton, HxInput, HxList, HxMessage, HxSkeleton } from "@gravionlabs/helix-ui";

import { commandErrorMessage } from "../../core/i18n/command-error";
import { MarkdownService } from "../../core/markdown/markdown.service";
import { parseExamples, type ExampleCall, type ExampleSegment } from "../../core/skills/skill-examples";
import type { SkillInfo } from "../../core/file/backend";
import { filterSkills } from "../../core/skills/skills-core";
import { SkillsService } from "../../core/skills/skills.service";
import { TerminalService } from "../../core/terminal/terminal.service";
import { VaultSkillsService } from "../../core/workspace/vault-skills.service";

/** An example segment with its rendered HTML (sanitized by the `MarkdownService`). */
export interface ExamplePart {
  html: string;
  calls: ExampleCall[];
}

/** The examples of a row: the parts, or why they are not there. */
type ExamplesState = { parts: ExamplePart[] } | { error: string } | null;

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
    let state: ExamplesState;
    try {
      const text = (await this.skills.readExamples(skill)) ?? "";
      const base = this.skills.vaultRoot();
      state = {
        parts: parseExamples(text, skill.name).map((segment: ExampleSegment) => ({
          html: this.markdown.render(segment.text, {
            filePath: base === null || skill.examples === null ? null : `${base}/${skill.examples}`,
            wikiRoot: null,
            math: false,
          }),
          calls: segment.kind === "calls" ? segment.calls : [],
        })),
      };
    } catch (err) {
      state = { error: commandErrorMessage(err) };
    }
    if (this.expanded().has(skill.file)) this.examples.update((all) => ({ ...all, [skill.file]: state }));
  }

  protected examplesOf(skill: SkillInfo): ExamplesState {
    return this.examples()[skill.file] ?? null;
  }

  protected errorOf(state: ExamplesState): string | null {
    return state !== null && "error" in state ? state.error : null;
  }

  protected partsOf(state: ExamplesState): ExamplePart[] {
    return state !== null && "parts" in state ? state.parts : [];
  }

  protected exampleLabel(name: string): string {
    return $localize`:@@skills.examples.aria:Examples of ${name}:name:`;
  }

  protected copyExampleLabel(line: string): string {
    return $localize`:@@skills.example.copy.aria:Copy ${line}:line:`;
  }

  protected runExampleLabel(line: string): string {
    return $localize`:@@skills.example.run.aria:Run ${line}:line:`;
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
