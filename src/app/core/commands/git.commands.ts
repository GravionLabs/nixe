import { inject } from "@angular/core";
import { GitService } from "../git/git.service";
import type { Command } from "./command-registry";

/** The commands about Git. */
export function gitCommands(): Command[] {
  const git = inject(GitService);
  return [
    {
      id: "git-sync",
      group: "Git",
      title: $localize`:@@command.sync-with-the-remote:Sync with the remote`,
      shortcut: "Mod+Shift+S",
      keys: ["Mod+Shift+S"],
      when: () => git.available(),
      run: () => git.sync(),
    },
  ];
}
