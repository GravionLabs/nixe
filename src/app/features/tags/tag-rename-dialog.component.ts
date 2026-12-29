import { Component, EventEmitter, Input, Output, computed, inject, signal } from "@angular/core";
import { HxButton, HxDialog, HxField, HxInput, HxMessage } from "@gravionlabs/helix-ui";

import { GitService } from "../../core/git/git.service";
import { pluralForm } from "../../core/i18n/ui-locale";
import { tagName, tagNameFault } from "../../core/tags/tag-name";
import { TagRenameService } from "../../core/tags/tag-rename.service";
import type { TagNode } from "../../core/tags/tag-tree";
import { TagsService } from "../../core/tags/tags.service";

/** Asks for the new name of a tag, says what the rename will do, and runs it (#2109). */
@Component({
  selector: "app-tag-rename-dialog",
  templateUrl: "./tag-rename-dialog.component.html",
  styleUrl: "./tag-rename-dialog.component.css",
  imports: [HxButton, HxDialog, HxField, HxInput, HxMessage],
})
export class TagRenameDialogComponent {
  private readonly tags = inject(TagsService);
  protected readonly renames = inject(TagRenameService);
  protected readonly git = inject(GitService);

  // Decorators: signal inputs and outputs are not registered when the specs run under the JIT compiler.
  @Input({ required: true }) set node(node: TagNode) {
    this.target.set(node);
    this.typed.set(node.tag);
  }
  /** The dialog is done: renamed, or given up. */
  @Output() readonly closed = new EventEmitter<void>();

  private readonly target = signal<TagNode | null>(null);
  protected readonly typed = signal("");
  protected readonly error = signal("");

  /** The other tag that has the typed name already. */
  protected readonly merges = computed(() => {
    const other = this.tags.find(tagName(this.typed()));
    return other && other.key !== this.target()?.key ? other : null;
  });
  protected readonly scope = computed(() => {
    const { tag, total } = this.target() ?? { tag: "", total: 0 };
    return pluralForm(total) === "one"
      ? $localize`:@@tags.rename.scope.one:“${tag}:tag:” or a tag below it is in 1 note. Nested tags are renamed with it.`
      : $localize`:@@tags.rename.scope.other:“${tag}:tag:” or a tag below it is in ${total}:count: notes. Nested tags are renamed with it.`;
  });
  /** A running rename can still be refused, and the reason shows here. */
  protected readonly canClose = (): boolean => !this.renames.busy();

  protected set(typed: string): void {
    this.typed.set(typed);
    this.error.set("");
  }

  protected async submit(event: Event): Promise<void> {
    event.preventDefault();
    const tag = this.target()?.tag;
    if (tag === undefined || this.renames.busy()) return;
    const name = tagName(this.typed());
    const fault = tagNameFault(name);
    if (fault !== null) return this.error.set(fault);
    const refused = name === tag ? null : await this.renames.rename(tag, name);
    if (refused === null) this.closed.emit();
    else this.error.set(refused);
  }
}
