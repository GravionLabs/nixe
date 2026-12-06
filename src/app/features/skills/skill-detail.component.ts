import { Component, computed, effect, inject, signal, untracked } from "@angular/core";
import { HxButton, HxMessage, HxSkeleton } from "@gravionlabs/helix-ui";

import { commandErrorMessage } from "../../core/i18n/command-error";
import { MarkdownService } from "../../core/markdown/markdown.service";
import {
  errorOf,
  partsOf,
  readExamplesState,
  type ExamplesState,
} from "../../core/skills/skill-examples";
import { SkillsService } from "../../core/skills/skills.service";
import { CURRENT_TAB, TabsService } from "../../core/tabs/tabs.service";
import { TerminalService } from "../../core/terminal/terminal.service";

/** The tab of one skill: its call, origin, description, actions and examples (#1159). */
@Component({
  selector: "app-skill-detail",
  templateUrl: "./skill-detail.component.html",
  styleUrl: "./skill-detail.component.css",
  imports: [HxButton, HxMessage, HxSkeleton],
})
export class SkillDetailComponent {
  protected readonly skills = inject(SkillsService);
  protected readonly terminal = inject(TerminalService);
  private readonly markdown = inject(MarkdownService);
  private readonly tab = inject(CURRENT_TAB);
  private readonly tabs = inject(TabsService);

  /** The skill the tab shows; null when it is gone (or the list is not read yet). */
  protected readonly skill = computed(() => {
    const file = this.tab.skill();
    return this.skills.skills().find((s) => s.file === file) ?? null;
  });
  protected readonly examples = signal<ExamplesState>(null);
  /** Unique per tab: two panes may each show a skill. */
  protected readonly examplesTitleId = `skill-examples-${this.tab.id}`;
  protected readonly errorOf = errorOf;
  protected readonly partsOf = partsOf;

  constructor() {
    void this.skills.refresh();
    // Reads the examples, and again when a file under the skill folders changes.
    effect(() => {
      const skill = this.skill();
      this.skills.revision();
      untracked(() => {
        if (skill === null || skill.examples === null) {
          this.examples.set(null);
          return;
        }
        void this.load(skill.file);
      });
    });
  }

  /** Closes the tab of a skill that is gone. */
  protected close(): void {
    const pane = this.tabs.panes().find((p) => p.tabs.some((t) => t.id === this.tab.id));
    if (pane) this.tabs.closeTab(pane.id, this.tab.id);
  }

  private async load(file: string): Promise<void> {
    const skill = this.skill();
    if (skill === null || skill.examples === null) return;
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
    if (this.skill()?.file === file) this.examples.set(state);
  }

  protected retryExamples(file: string): void {
    this.examples.set(null);
    void this.load(file);
  }

  protected copyExampleLabel(line: string): string {
    return $localize`:@@skills.example.copy.aria:Copy ${line}:line:`;
  }

  protected runExampleLabel(line: string): string {
    return $localize`:@@skills.example.run.aria:Run ${line}:line:`;
  }
}
