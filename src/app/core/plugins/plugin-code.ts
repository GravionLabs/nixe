/**
 * The code of a plugin as the host runs it (ADR 0023): `main.js` as the body of a function with the
 * parameters of the CommonJS shim. The core wraps it in `src-tauri/src/plugins/code.rs`; both sides
 * must agree, and `plugin-code.spec.ts` checks that they do.
 */

/** The parameters of the shim, in this order: `SHIM` of `code.rs`. */
export const PLUGIN_CODE_PARAMETERS = [
  "module",
  "exports",
  "require",
  "createEl",
  "createDiv",
  "createSpan",
] as const;

/** The global function the wrapped code hands itself to, with the plugin id: `HANDOVER` of `code.rs`. */
export const PLUGIN_CODE_HANDOVER = "__nixePluginCode";

/** The function the wrapped `main.js` is, called with the arguments of the shim. */
export type PluginCode = (
  module: { exports: unknown },
  exports: unknown,
  require: (name: string) => unknown,
  createEl: () => unknown,
  createDiv: () => unknown,
  createSpan: () => unknown,
) => void;

/** Where the host gets the code of a plugin from: a script in the app, a stand-in in the specs. */
export interface PluginCodeLoader {
  /** The code of `main.js` of the plugin `id`; rejects when it cannot be loaded or does not parse. */
  load(id: string): Promise<PluginCode>;
}
