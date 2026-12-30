/** The rows of the settings page that have a component of their own; independent of any registry. */

import type { TemplateRef } from "@angular/core";

import type { Command } from "../commands/command-registry";
import type { SignInCode } from "../file/backend-git";

/** The templates of the rows with a component of their own, declared by the host of the settings view. */
export interface SettingRowTemplates {
  shortcut: TemplateRef<unknown>;
  token: TemplateRef<unknown>;
  locations: TemplateRef<unknown>;
  toolbar: TemplateRef<unknown>;
  unmapped: TemplateRef<unknown>;
}

/** The keyboard shortcut of a command: recorded, changed, removed and reset. */
export interface ShortcutSetting {
  id: string;
  label: string;
  commandId: string;
}

/** The access token for GitHub: saved, replaced or deleted; it is never read back. */
export interface GitTokenSetting {
  id: string;
  stored: () => boolean;
  /** Set while a running sync waits for a token. */
  prompt: () => "required" | "failed" | null;
  save: (token: string) => Promise<void>;
  remove: () => Promise<void>;
  cancelPrompt: () => void;
  /** Sign-in through the GitHub CLI or the device flow; absent when the app has no Git. */
  gh?: {
    available: () => boolean;
    /** The one-time code of a running web login. */
    code: () => SignInCode | null;
    busy: () => boolean;
    error: () => string;
    /** The result of the last sign-in, for a few seconds. */
    notice: () => string;
    /** Hosts to sign in to: github.com and the configured Enterprise host. */
    hosts: () => string[];
    signIn: (host: string) => Promise<void>;
    cancel: () => Promise<void>;
  };
}

/** The own location variables of the device (#495): listed, added, edited and removed. */
export interface LocationsSetting {
  id: string;
  variables: () => readonly { name: string; path: string }[];
  /** Saves `name` as `path`; `previous` is the name of an edited row. Rejects with the reason. */
  save: (name: string, path: string, previous: string | null) => Promise<void>;
  remove: (name: string) => Promise<void>;
  /** The built-in names, which an own variable cannot take. */
  reserved: readonly string[];
}

/** The buttons of the toolbar (#1213): added, removed, ordered and reset. */
export interface ToolbarSetting {
  id: string;
  /** The stored command ids in their order; ids without a command are among them. */
  ids: () => readonly string[];
  /** All commands; the row offers the ones with an icon. */
  commands: () => readonly Command[];
  set: (ids: string[]) => void;
  reset: () => void;
}

/** The parts of Obsidian's API a plugin used that Nixe does not map (#1985): listed and copied. */
export interface UnmappedSetting {
  id: string;
  /** Sorted, at least one. */
  names: readonly string[];
}
