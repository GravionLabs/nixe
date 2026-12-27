import { InjectionToken } from "@angular/core";
import type { WritableSignal } from "@angular/core";

import type { BaseResult, BaseView } from "../../core/file/backend";
import type { BaseChoice } from "../../core/tabs/tabs.service";

/** A base shown in a note: a ```base block, or an embed of a `.base` file. */
export type BaseBlock = (
  | {
      /** The YAML of the base. */
      source: string;
    }
  | {
      /** The target of the embed: `File.base` or `File.base#View name`. */
      embed: string;
    }
) & {
  /** The note that embeds the base, as an absolute path: `this` in its expressions. */
  note: string | null;
  /** The view and sort chosen in the block. */
  choice: WritableSignal<BaseChoice>;
  /** The cells of its table can be edited (the live preview); else the values are read-only. */
  editable?: boolean;
  /** Holds the last answer, which a block drawn again shows while nothing changed. */
  answer?: { current: KeptAnswer | null };
};

/** What a base showed for `key`: the file, the choice and the state of the vault index. */
export interface KeptAnswer {
  key: string;
  views: BaseView[];
  active: number | null;
  result: BaseResult | null;
  error: string | null;
}

/** Provided to a `BaseComponent` that shows a base in a note instead of the file of its tab. */
export const BASE_BLOCK = new InjectionToken<BaseBlock>("BASE_BLOCK");
