import { DOCUMENT, Injectable, InjectionToken, inject } from "@angular/core";
import { convertFileSrc } from "@tauri-apps/api/core";

import { PLUGIN_CODE_HANDOVER, type PluginCode, type PluginCodeLoader } from "./plugin-code";

/** The protocol of the core that serves the code of a confirmed plugin (ADR 0023). */
const SCHEME = "nixe-plugin";

/**
 * Loads the code of a plugin with a `<script>` element from the `nixe-plugin` protocol, the one
 * script source the CSP admits besides the app (ADR 0023). The core answers only for a plugin that
 * is enabled and confirmed on this machine, so the CSP holds without `'unsafe-eval'`.
 */
@Injectable({ providedIn: "root" })
export class PluginScriptService implements PluginCodeLoader {
  private readonly document = inject(DOCUMENT);
  /** The plugins whose script is loading, with what takes their code when it hands it over. */
  private readonly waiting = new Map<string, (code: PluginCode) => void>();

  constructor() {
    const win = this.document.defaultView as unknown as Record<string, unknown> | null;
    if (!win) return;
    win[PLUGIN_CODE_HANDOVER] = (id: unknown, code: unknown) => {
      if (typeof id === "string" && typeof code === "function")
        this.waiting.get(id)?.(code as PluginCode);
    };
  }

  load(id: string): Promise<PluginCode> {
    if (this.waiting.has(id))
      return Promise.reject(new Error(`The code of the plugin "${id}" is already loading`));
    const win = this.document.defaultView;
    const script = this.document.createElement("script");
    // Cross-origin with CORS: else an error of the plugin shows only as "Script error.".
    script.crossOrigin = "anonymous";
    script.src = convertFileSrc(id, SCHEME);
    return new Promise<PluginCode>((resolve, reject) => {
      let code: PluginCode | null = null;
      // A syntax error throws nowhere: the window reports it, and the script hands nothing over.
      let failure: unknown = null;
      const onError = (event: ErrorEvent) => {
        if (event.filename === script.src) failure = event.error ?? new Error(event.message);
      };
      const done = () => {
        this.waiting.delete(id);
        win?.removeEventListener("error", onError);
        script.remove();
      };
      this.waiting.set(id, (handed) => (code = handed));
      win?.addEventListener("error", onError);
      script.addEventListener("load", () => {
        done();
        if (code) resolve(code);
        else reject(failure ?? new Error(`The main.js of the plugin "${id}" handed over no code`));
      });
      script.addEventListener("error", () => {
        done();
        reject(new Error(`The code of the plugin "${id}" could not be loaded`));
      });
      this.document.head.append(script);
    });
  }
}

/** Where the host loads plugin code from; the specs and the demo build replace it. */
export const PLUGIN_CODE_LOADER = new InjectionToken<PluginCodeLoader>("PLUGIN_CODE_LOADER", {
  providedIn: "root",
  factory: () => inject(PluginScriptService),
});
