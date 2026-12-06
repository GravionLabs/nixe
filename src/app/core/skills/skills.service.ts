import { Injectable, computed, effect, inject, signal, untracked } from "@angular/core";

import type { SkillAgentInfo, SkillInfo, VaultChange } from "../file/backend";
import { backend } from "../file/backend";
import { commandErrorMessage } from "../i18n/command-error";
import { scriptsSupported } from "../scripts/scripts-platform";
import { SettingsService } from "../settings/settings.service";
import { TabsService } from "../tabs/tabs.service";
import { WorkspaceService } from "../workspace/workspace.service";
import { skillCall, touchesSkills } from "./skills-core";

/** The skills of the open vault (#1121): the list of the Skills view and opening a `SKILL.md`. Desktop only. */
@Injectable({ providedIn: "root" })
export class SkillsService {
  private readonly workspace = inject(WorkspaceService);
  private readonly tabs = inject(TabsService);
  private readonly settings = inject(SettingsService);

  /** Like the scripts: iOS has no Skills view. */
  readonly supported = scriptsSupported();

  /** The skills of the open vault. */
  readonly skills = signal<SkillInfo[]>([]);
  /** True while the list is read. */
  readonly loading = signal(false);
  /** True once the list of the open vault was read, or reading it failed. */
  readonly listed = signal(false);
  /** The last reading of the list failed. */
  readonly listFailed = signal(false);
  /** A message for the toast; the app clears it. */
  readonly notice = signal<string | null>(null);

  /** The agents of the table in the core, with whether each is installed (#1122); empty until read. */
  readonly agents = signal<SkillAgentInfo[]>([]);
  /** The reference to a skill in the syntax of the chosen agent: a function of the skill name. */
  readonly call = computed(() => {
    const agents = this.agents();
    const agent = this.settings.skillAgent();
    return (name: string) => skillCall(agents, agent, name);
  });

  private listing = 0;

  constructor() {
    if (!this.supported) return;
    void this.loadAgents();
    effect(() => {
      this.workspace.vaultRoot();
      untracked(() => {
        this.skills.set([]);
        this.listed.set(false);
        this.listFailed.set(false);
        void this.refresh();
      });
    });
  }

  /** Reads the table of the agents; a failure leaves it empty, so a call uses `/`. */
  async loadAgents(): Promise<void> {
    if (!this.supported) return;
    try {
      this.agents.set(await backend.skillAgents());
    } catch (err) {
      console.warn("the agents for skills cannot be listed", err);
    }
  }

  /** Puts the reference to the skill in the syntax of the chosen agent on the clipboard. */
  async copyCall(name: string): Promise<void> {
    try {
      await navigator.clipboard.writeText(this.call()(name));
    } catch (err) {
      this.notice.set(
        $localize`:@@skills.copyFailed:The call could not be copied: ${commandErrorMessage(err)}:error:`,
      );
    }
  }

  /** Reads the list of the open vault again; a failure keeps no skill. */
  async refresh(): Promise<void> {
    if (!this.supported) return;
    const vault = this.workspace.vaultRoot();
    const request = ++this.listing;
    let list: SkillInfo[] = [];
    let failed = false;
    this.loading.set(true);
    if (vault !== null) {
      try {
        list = await backend.skillsList();
      } catch (err) {
        failed = true;
        console.warn("vault skills cannot be listed", err);
      }
    }
    // A newer request, or another vault, has the say.
    if (request !== this.listing || vault !== this.workspace.vaultRoot()) return;
    this.skills.set(list);
    this.listFailed.set(failed);
    this.listed.set(true);
    this.loading.set(false);
  }

  /** The vault watcher reported changes. */
  async onVaultChanged(changes: readonly VaultChange[]): Promise<void> {
    const touched = changes.some(
      (c) => touchesSkills(c.path) || (c.from !== undefined && touchesSkills(c.from)),
    );
    if (touched) await this.refresh();
  }

  /** Opens the `SKILL.md` of a skill in the editor. */
  async open(file: string): Promise<void> {
    const vault = this.workspace.vaultRoot();
    if (!this.supported || vault === null) return;
    try {
      await this.tabs.openPinned(`${vault}/${file}`);
    } catch (err) {
      this.notice.set(
        $localize`:@@skills.openFailed:The skill could not be opened: ${commandErrorMessage(err)}:error:`,
      );
    }
  }
}
