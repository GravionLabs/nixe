import { Injectable, Injector, computed, effect, inject, signal, untracked } from "@angular/core";

import type { SkillAgentInfo, SkillInfo, VaultChange } from "../file/backend";
import { backend } from "../file/backend";
import { CommandRegistry } from "../commands/command-registry";
import { PaletteService } from "../commands/palette.service";
import { commandErrorMessage } from "../i18n/command-error";
import { scriptsSupported } from "../scripts/scripts-platform";
import { SettingsService } from "../settings/settings.service";
import { TabsService } from "../tabs/tabs.service";
import { TerminalService } from "../terminal/terminal.service";
import { WorkspaceService } from "../workspace/workspace.service";
import { skillCall, touchesSkills } from "./skills-core";

/** The skills of the open vault (#1121): the list of the Skills view and opening a `SKILL.md`. Desktop only. */
@Injectable({ providedIn: "root" })
export class SkillsService {
  private readonly workspace = inject(WorkspaceService);
  private readonly tabs = inject(TabsService);
  private readonly settings = inject(SettingsService);
  private readonly terminal = inject(TerminalService);
  private readonly commands = inject(CommandRegistry);
  /** The palette is looked up when the command runs: it needs most of the app. */
  private readonly injector = inject(Injector);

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

  /** The open vault, for the path of a file a skill names. */
  vaultRoot(): string | null {
    return this.workspace.vaultRoot();
  }

  /** The skill whose run dialog is open (#1123), or null. */
  readonly runRequest = signal<SkillInfo | null>(null);

  /** The arguments the run dialog starts with: filled in by an example (#1124), else empty. */
  readonly runArgs = signal("");
  /** Counts the changes under the skill folders: an open row reads its examples again. */
  readonly revision = signal(0);

  private listing = 0;

  constructor() {
    if (!this.supported) return;
    void this.loadAgents();
    this.commands.register({
      id: "run-skill",
      group: "Vault",
      title: $localize`:@@command.runSkill:Run skill…`,
      when: () => this.terminal.supported && this.workspace.vaultRoot() !== null,
      run: () => this.pick(),
    });
    effect(() => {
      this.workspace.vaultRoot();
      untracked(() => {
        this.runRequest.set(null);
        this.runArgs.set("");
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
    await this.copyText(this.call()(name));
  }

  private async copyText(text: string): Promise<void> {
    try {
      await navigator.clipboard.writeText(text);
    } catch (err) {
      this.notice.set(
        $localize`:@@skills.copyFailed:The call could not be copied: ${commandErrorMessage(err)}:error:`,
      );
    }
  }

  /** The palette lists the skills of the vault; the chosen one opens the run dialog. */
  async pick(): Promise<void> {
    if (!this.listed()) await this.refresh();
    const palette = this.injector.get(PaletteService);
    palette.choose(
      this.skills().map((skill) => ({ label: `/${skill.name}`, run: () => this.ask(skill) })),
    );
  }

  /** Puts `args` after the call of `name` on the clipboard, in the syntax of the chosen agent. */
  async copyExample(name: string, args: string): Promise<void> {
    await this.copyText(`${this.call()(name)}${args}`.trimEnd());
  }

  /** The text of the `EXAMPLES.md` of `skill`; read when its row is expanded. Rejects when unreadable. */
  async readExamples(skill: SkillInfo): Promise<string | null> {
    const vault = this.workspace.vaultRoot();
    if (!this.supported || vault === null || skill.examples === null) return null;
    return backend.readTextFile(`${vault}/${skill.examples}`);
  }

  /** The text of the `SKILL.md` of `skill`; read when its instructions are expanded. Rejects when unreadable. */
  async readInstructions(skill: SkillInfo): Promise<string | null> {
    const vault = this.workspace.vaultRoot();
    if (!this.supported || vault === null) return null;
    return backend.readTextFile(`${vault}/${skill.file}`);
  }

  /** Opens the run dialog of `skill`, with `args` in the field; the table of the agents is read again, an agent may be installed now. */
  ask(skill: SkillInfo, args = ""): void {
    if (!this.supported || !this.terminal.supported) return;
    this.runArgs.set(args);
    this.runRequest.set(skill);
    void this.loadAgents();
  }

  /**
   * Starts `skill` with `args` in a new terminal tab of the vault root, with `agent` for this run only:
   * the setting stays. The core builds program and arguments and checks the name against the vault.
   * Resolves to null once the tab is open (or the user declined to enable the terminal), else to the
   * text for the user, e.g. the install hint of an agent that is not on the `PATH`.
   */
  async run(skill: SkillInfo, args: string, agent: string): Promise<string | null> {
    try {
      await this.terminal.openSkill({ agent, skill: skill.name, args });
    } catch (err) {
      return commandErrorMessage(err);
    }
    if (this.runRequest() === skill) this.runRequest.set(null);
    return null;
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
    if (!touched) return;
    this.revision.update((n) => n + 1);
    await this.refresh();
  }

  /** The vault was scanned again after lost events: the skills may have changed. */
  async onVaultRescanned(): Promise<void> {
    this.revision.update((n) => n + 1);
    await this.refresh();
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
