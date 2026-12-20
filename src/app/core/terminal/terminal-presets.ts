/** An agent CLI that opens in its own tab in the vault root; `id` names the preset in the Rust core (`terminal.rs`). */
export interface TerminalPreset {
  readonly id: string;
  readonly title: string;
  readonly commandId: string;
  readonly commandTitle: string;
  /** The Lucide icon of the agent that runs in the tab (`TERMINAL_ICON_PATHS`); none for a shell. */
  readonly icon?: string;
}

/**
 * The presets are data: a new entry adds a command and a button, with a matching entry in `PRESETS` in Rust.
 * The texts are getters: a constant is evaluated before the translation is loaded.
 */
export const TERMINAL_PRESETS: readonly TerminalPreset[] = [
  {
    id: "claude",
    get title() {
      return $localize`:the name of the agent@@terminal.preset.claude:Claude`;
    },
    commandId: "open-claude-in-vault",
    get commandTitle() {
      return $localize`:@@terminal.preset.claude.command:Open Claude in the vault`;
    },
    icon: "asterisk",
  },
  {
    id: "copilot",
    get title() {
      return $localize`:the name of the agent@@terminal.preset.copilot:Copilot`;
    },
    commandId: "open-copilot-in-vault",
    get commandTitle() {
      return $localize`:@@terminal.preset.copilot.command:Open Copilot in the vault`;
    },
    icon: "plane",
  },
];

/** Presets that no button or command lists; the Rust core knows them by `id`. */
export const SKILLS_UPDATE_PRESET: TerminalPreset = {
  id: "skills-update",
  get title() {
    return $localize`:@@terminal.preset.skillsUpdate:Skills update`;
  },
  commandId: "update-vault-skills",
  get commandTitle() {
    return $localize`:@@terminal.preset.skillsUpdate.command:Update vault skills`;
  },
  icon: "asterisk",
};

/** Installs the `vault-setup` of GravionLabs/nixe into a vault whose lock still names GravionLabs/skills (#1070). */
export const VAULT_SETUP_INSTALL_PRESET: TerminalPreset = {
  id: "vault-setup-install",
  get title() {
    return $localize`:@@terminal.preset.setupInstall:Vault setup install`;
  },
  commandId: "install-vault-setup",
  get commandTitle() {
    return $localize`:@@terminal.preset.setupInstall.command:Install the vault setup skill`;
  },
};

export const VAULT_SETUP_PRESET: TerminalPreset = {
  id: "claude-vault-setup",
  get title() {
    return $localize`:@@terminal.preset.setup:Vault setup`;
  },
  commandId: "vault-setup-update",
  get commandTitle() {
    return $localize`:@@terminal.preset.setup.command:Update the vault setup with Claude`;
  },
  icon: "asterisk",
};

/** Installs the skills `skills` of GravionLabs/nixe into the vault: a new vault's profiles (#1100). `id` carries the list for the Rust core. */
export function skillsAddPreset(skills: readonly string[]): TerminalPreset {
  return {
    id: `skills-add:${skills.join(",")}`,
    get title() {
      return $localize`:@@terminal.preset.skillsInstall:Skills install`;
    },
    commandId: "install-vault-skills",
    get commandTitle() {
      return $localize`:@@terminal.preset.skillsInstall.command:Install the vault skills`;
    },
  };
}

/** The agent the toolbar of the panel opens with one click, until the user picks another. */
export const DEFAULT_MAIN_AGENT = "claude";

/** What the first tab of the panel runs: the main agent (#1361) or, as before, the shell. */
export type TerminalOpenWith = "agent" | "shell";

/**
 * The agent of the first tab: `wanted` when its CLI is installed, else the first installed preset in the
 * order of `TERMINAL_PRESETS`; null (the shell) when none is.
 */
export function firstTabPreset(
  wanted: string,
  installed: ReadonlySet<string>,
): TerminalPreset | null {
  return (
    TERMINAL_PRESETS.find((p) => p.id === wanted && installed.has(p.id)) ??
    TERMINAL_PRESETS.find((p) => installed.has(p.id)) ??
    null
  );
}

/** The id of a preset of the toolbar; anything else is the default. */
export function sanitizeMainAgent(value: unknown): string {
  return TERMINAL_PRESETS.some((p) => p.id === value) ? (value as string) : DEFAULT_MAIN_AGENT;
}
