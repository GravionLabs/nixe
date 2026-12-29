import { Injectable, effect, inject, signal, untracked } from "@angular/core";

import { DialogService } from "../dialog/dialog.service";
import { CommandRegistry } from "../commands/command-registry";
import { backend } from "../file/backend";
import { joinPath } from "../markdown/paths";
import {
  SKILLS_UPDATE_PRESET,
  VAULT_SETUP_INSTALL_PRESET,
  VAULT_SETUP_PRESET,
} from "../terminal/terminal-presets";
import { TerminalService } from "../terminal/terminal.service";
import { WorkspaceService } from "./workspace.service";

export const SKILLS_LOCK = "skills-lock.json";

export const vaultSetupOffer = (): string =>
  $localize`:@@workspace.skills.offer:The skills are updated. The core rules of CLAUDE.md are updated by “/vault-setup update”. Start it now with Claude in a new terminal tab?`;

export const vaultSetupMovedOffer = (): string =>
  $localize`:@@workspace.skills.movedOffer:The vault skills moved to GravionLabs/nixe. The skills “vault-setup” is installed from there now. The other skills are moved and the core rules of CLAUDE.md are updated by “/vault-setup update”. Start it now with Claude in a new terminal tab?`;

const OLD_SOURCE = "GravionLabs/skills";

/** True when the lock names the old source for a vault skill (`vault-*`). An unreadable lock is false. */
export function lockHasOldSource(text: string): boolean {
  try {
    const skills = (JSON.parse(text) as { skills?: Record<string, { source?: unknown }> }).skills;
    if (typeof skills !== "object" || skills === null) return false;
    return Object.entries(skills).some(
      ([name, entry]) =>
        name.startsWith("vault-") &&
        typeof entry?.source === "string" &&
        entry.source.toLowerCase() === OLD_SOURCE.toLowerCase(),
    );
  } catch {
    return false;
  }
}

/**
 * Updates the skills of a vault that has `skills-lock.json` by `npx skills update -y` in a terminal
 * tab (#445). A vault whose lock still names GravionLabs/skills for a vault skill first installs
 * `vault-setup` from GravionLabs/nixe, because the installed one does not know the move (#1070).
 * Nothing is committed: the files it changes are ordinary changes of the Git view.
 */
@Injectable({ providedIn: "root" })
export class VaultSkillsService {
  private readonly dialog = inject(DialogService);
  private readonly workspace = inject(WorkspaceService);
  private readonly terminal = inject(TerminalService);
  private readonly commands = inject(CommandRegistry);

  /** The open vault has a `skills-lock.json`. */
  readonly available = signal(false);
  /** The lock still names GravionLabs/skills for a vault skill. */
  readonly moved = signal(false);

  constructor() {
    if (!this.terminal.supported) return;
    effect(() => {
      this.workspace.vaultRoot();
      untracked(() => void this.refresh());
    });
    this.commands.register({
      id: SKILLS_UPDATE_PRESET.commandId,
      group: "Vault",
      title: SKILLS_UPDATE_PRESET.commandTitle,
      when: () => this.available(),
      run: () => this.update(),
    });
  }

  /** Looks for `skills-lock.json` in the vault root again. */
  async refresh(): Promise<void> {
    const root = this.workspace.vaultRoot();
    if (root === null) {
      this.available.set(false);
      this.moved.set(false);
      return;
    }
    const path = joinPath(root, SKILLS_LOCK);
    const found = await backend.isFile(path).catch(() => false);
    const old = found ? lockHasOldSource(await backend.readTextFile(path).catch(() => "")) : false;
    if (this.workspace.vaultRoot() !== root) return;
    this.available.set(found);
    this.moved.set(old);
  }

  /** Opens a terminal tab that runs the update; once it has ended, offers the update of `CLAUDE.md`. */
  async update(): Promise<void> {
    if (!this.available()) return;
    await this.refresh();
    if (!this.available()) return;
    const moved = this.moved();
    await this.terminal.openPreset(
      moved ? VAULT_SETUP_INSTALL_PRESET : SKILLS_UPDATE_PRESET,
      () => void this.offerSetup(moved),
    );
  }

  private async offerSetup(moved: boolean): Promise<void> {
    const yes = await this.dialog.ask(moved ? vaultSetupMovedOffer() : vaultSetupOffer(), {
      title: $localize`:@@workspace.skills.title:Update vault skills`,
      okLabel: $localize`:@@workspace.skills.ok:Start Claude`,
      cancelLabel: $localize`:@@workspace.skills.cancel:Not now`,
    });
    if (yes) await this.terminal.openPreset(VAULT_SETUP_PRESET);
  }
}
