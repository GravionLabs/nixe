import { computed, signal, type Signal } from "@angular/core";

import { backend } from "../../core/file/backend";

/** The tags of a link dialog: the chosen ones, the typed text and the completion from the vault. */
export class TagInput {
  readonly tags = signal<readonly string[]>([]);
  /** The text of the tag field that is no tag of the list yet. */
  readonly text = signal("");
  private readonly vaultTags = signal<readonly string[]>([]);
  readonly suggestions: Signal<string[]> = computed(() => {
    const chosen = new Set(this.tags().map((tag) => tag.toLowerCase()));
    return this.vaultTags().filter((tag) => !chosen.has(tag.toLowerCase()));
  });

  async load(): Promise<void> {
    try {
      this.vaultTags.set((await backend.tags()).map((t) => t.tag));
    } catch {
      // Without the index there is no completion.
    }
  }

  /** Moves the words of the tag field into the list of tags. */
  add(): void {
    const next = [...this.tags()];
    for (const word of this.text().split(/[\s,]+/)) {
      const tag = word.replace(/^#+/, "");
      if (tag && !next.some((t) => t.toLowerCase() === tag.toLowerCase())) next.push(tag);
    }
    this.tags.set(next);
    this.text.set("");
  }

  remove(tag: string): void {
    this.tags.update((tags) => tags.filter((t) => t !== tag));
  }

  /** Enter and the comma take the typed tag; Enter in the empty field submits the form. */
  key(event: KeyboardEvent): void {
    if (event.key === "," || (event.key === "Enter" && this.text().trim())) {
      event.preventDefault();
      this.add();
    }
  }
}
