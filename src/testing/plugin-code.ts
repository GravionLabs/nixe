import type { Provider } from "@angular/core";
import { TestBed } from "@angular/core/testing";

import {
  PLUGIN_CODE_HANDOVER,
  PLUGIN_CODE_PARAMETERS,
  type PluginCode,
  type PluginCodeLoader,
} from "../app/core/plugins/plugin-code";
import { PLUGIN_MANIFEST } from "../app/core/plugins/plugin-discovery";
import { PluginHost } from "../app/core/plugins/plugin-host";
import { PLUGIN_CODE_LOADER } from "../app/core/plugins/plugin-script.service";

/** The part of Node's `vm` the stand uses; the type check of the app has no Node types. */
interface Vm {
  runInThisContext(code: string, options: { filename: string }): unknown;
}

/** Runs `code` as a script of the page, as the webview runs the core's answer. */
function runScript(code: string, filename: string): void {
  const { process } = globalThis as unknown as { process: { getBuiltinModule(id: string): Vm } };
  process.getBuiltinModule("node:vm").runInThisContext(code, { filename });
}

/**
 * Stands in for the `nixe-plugin` protocol of the core in specs, which have neither the core nor a
 * webview: runs the `main.js` text it was given as a script, wrapped as the core wraps it
 * (`src-tauri/src/plugins/code.rs`), and takes the code it hands over. A syntax error rejects the
 * load, as the script does in the app.
 */
export class PluginCodeStand implements PluginCodeLoader {
  private readonly sources = new Map<string, string>();
  /** The ids in the order they were loaded. */
  readonly loaded: string[] = [];

  /** The `main.js` of the plugin `id` from now on. */
  set(id: string, mainJs: string): void {
    this.sources.set(id, mainJs);
  }

  load(id: string): Promise<PluginCode> {
    this.loaded.push(id);
    const mainJs = this.sources.get(id);
    if (mainJs === undefined) return Promise.reject(new Error(`No main.js for "${id}"`));
    const global = globalThis as Record<string, unknown>;
    let code: PluginCode | null = null;
    global[PLUGIN_CODE_HANDOVER] = (handed: string, run: PluginCode) => {
      if (handed === id) code = run;
    };
    const wrapped = `globalThis.${PLUGIN_CODE_HANDOVER}(${JSON.stringify(id)}, function (${PLUGIN_CODE_PARAMETERS.join(", ")}) {${mainJs}\n});\n`;
    try {
      runScript(wrapped, `nixe-plugin://localhost/${id}`);
    } catch (err) {
      return Promise.reject(err);
    } finally {
      delete global[PLUGIN_CODE_HANDOVER];
    }
    return code ? Promise.resolve(code) : Promise.reject(new Error(`No code from "${id}"`));
  }
}

/** Provides a `PluginCodeStand` as the loader of the host. */
export function providePluginCodeStand(): Provider {
  return { provide: PLUGIN_CODE_LOADER, useClass: PluginCodeStand };
}

/** The stand of the current `TestBed`. */
export function pluginCodeStand(): PluginCodeStand {
  const loader = TestBed.inject(PLUGIN_CODE_LOADER);
  if (!(loader instanceof PluginCodeStand)) throw new Error("providePluginCodeStand() is missing");
  return loader;
}

/** Serves `mainJs` for the plugin of `manifest`, unless the manifest is invalid. */
function serve(manifest: unknown, mainJs: string): void {
  const parsed = PLUGIN_MANIFEST.safeParse(manifest);
  if (parsed.success) pluginCodeStand().set(parsed.data.id, mainJs);
}

/** The `PluginList.vault` of the specs; their fake core does not compare it. */
const VAULT_KEY = "/vault";

/** `PluginHost.enable` with `mainJs` as the code of the plugin; resolves to the host. */
export async function enablePlugin(manifest: unknown, mainJs: string): Promise<PluginHost> {
  serve(manifest, mainJs);
  const host = TestBed.inject(PluginHost);
  await host.enable(manifest, VAULT_KEY);
  return host;
}

/** `PluginHost.reload` with `mainJs` as the new code of the plugin. */
export function reloadPlugin(manifest: unknown, mainJs: string): Promise<void> {
  serve(manifest, mainJs);
  return TestBed.inject(PluginHost).reload(manifest, VAULT_KEY);
}
