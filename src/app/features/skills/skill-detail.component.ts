import { Component, computed, effect, inject, signal, untracked } from "@angular/core";
import { HxButton, HxMessage, HxSkeleton } from "@gravionlabs/helix-ui";

import { commandErrorMessage } from "../../core/i18n/command-error";
import { LinkClickService } from "../../core/links/link-click.service";
import { keepWikiTargets } from "../../core/links/link-targets";
import { MarkdownService } from "../../core/markdown/markdown.service";
import { joinPath } from "../../core/markdown/paths";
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
  // A click on a link of the rendered Markdown; the link itself takes the keyboard.
  host: { "(click)": "onLinkClick($event)" },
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
  private readonly links = inject(LinkClickService);

  /** The skill the tab shows; null when it is gone (or the list is not read yet). */
  protected readonly skill = computed(() => {
    const file = this.tab.skill();
    return this.skills.skills().find((s) => s.file === file) ?? null;
  });
  protected readonly examples = signal<ExamplesState>(null);
  /** Whether *How the skill works* is expanded; collapsed by default. */
  protected readonly instructionsOpen = signal(false);
  /** The rendered body of `SKILL.md`, or why it is not there; null while not read. */
  protected readonly instructions = signal<{ html: string } | { error: string } | null>(null);
  protected readonly instructionsId = `skill-instructions-${this.tab.id}`;
  /** Unique per tab: two panes may each show a skill. */
  protected readonly examplesTitleId = `skill-examples-${this.tab.id}`;
  protected readonly errorOf = errorOf;
  protected readonly instructionsError = (
    state: { html: string } | { error: string } | null,
  ): string | null => (state !== null && "error" in state ? state.error : null);
  protected readonly instructionsHtml = (
    state: { html: string } | { error: string } | null,
  ): string => (state !== null && "html" in state ? state.html : "");
  protected readonly partsOf = partsOf;

  constructor() {
    void this.skills.refresh();
    // Reads SKILL.md while the section is expanded, and again when a skill file changes.
    effect(() => {
      const skill = this.skill();
      const open = this.instructionsOpen();
      this.skills.revision();
      untracked(() => {
        if (!open || skill === null) {
          this.instructions.set(null);
          return;
        }
        void this.loadInstructions(skill.file);
      });
    });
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

  protected toggleInstructions(): void {
    this.instructionsOpen.update((open) => !open);
  }

  /** Closes the tab of a skill that is gone. */
  protected close(): void {
    const pane = this.tabs.panes().find((p) => p.tabs.some((t) => t.id === this.tab.id));
    if (pane) this.tabs.closeTab(pane.id, this.tab.id);
  }

  /** A link of the rendered examples or instructions, relative to the skill's `SKILL.md`. */
  protected onLinkClick(event: Event): Promise<void> {
    const root = this.skills.vaultRoot();
    const skill = this.skill();
    return this.links.handle(event, {
      from: root && skill ? joinPath(root, skill.file) : null,
      notify: (message) => this.tabs.notice.set(message),
    });
  }

  private async load(file: string): Promise<void> {
    const skill = this.skill();
    if (skill === null || skill.examples === null) return;
    const base = this.skills.vaultRoot();
    const state = await readExamplesState(
      skill.name,
      () => this.skills.readExamples(skill),
      (text) =>
        keepWikiTargets(
          this.markdown.render(text, {
            filePath: base === null || skill.examples === null ? null : `${base}/${skill.examples}`,
            wikiRoot: null,
            math: false,
          }),
        ),
      commandErrorMessage,
    );
    if (this.skill()?.file === file) this.examples.set(state);
  }

  private async loadInstructions(file: string): Promise<void> {
    const skill = this.skill();
    if (skill === null) return;
    let state: { html: string } | { error: string };
    try {
      const text = (await this.skills.readInstructions(skill)) ?? "";
      const base = this.skills.vaultRoot();
      state = {
        html: keepWikiTargets(
          this.markdown.renderNote(text, {
            filePath: base === null ? null : `${base}/${skill.file}`,
            wikiRoot: null,
            math: false,
          }).body,
        ),
      };
    } catch (err) {
      state = { error: commandErrorMessage(err) };
    }
    if (this.skill()?.file === file && this.instructionsOpen()) this.instructions.set(state);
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
