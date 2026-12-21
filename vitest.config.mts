import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { defineConfig, type Plugin } from "vitest/config";
import { maxWorkers } from "./test/helpers/max-workers";

/**
 * Specs compile components with JIT and without the Angular resource transform, so a `templateUrl`
 * is never loaded. This plugin inlines the file as `template` when Vitest loads a component source
 * (not a spec), as the Angular build does at compile time. Every component keeps its template in a
 * `.html` file (#273, `nixe/no-inline-template`). `styleUrl` stays as it is.
 */
function inlineTemplateUrls(): Plugin {
  const templateUrl = /\btemplateUrl:\s*(["'])(\.{1,2}\/[^"']+\.html)\1/g;
  return {
    name: "nixe:inline-template-urls",
    enforce: "pre",
    transform(code, id) {
      const file = id.split("?")[0];
      const component = file.endsWith(".ts") && !file.endsWith(".spec.ts");
      if (!component || file.includes("/node_modules/") || !code.includes("templateUrl"))
        return null;
      let changed = false;
      const out = code.replace(templateUrl, (_match, _quote, path: string) => {
        const html = resolve(dirname(file), path);
        this.addWatchFile(html);
        changed = true;
        return `template: ${JSON.stringify(readFileSync(html, "utf8"))}`;
      });
      return changed ? { code: out, map: null } : null;
    },
  };
}

export default defineConfig({
  plugins: [inlineTemplateUrls()],
  test: {
    include: ["src/**/*.spec.ts", "test/**/*.test.ts"],
    // The skill tests (test/skills) start pwsh, git and node processes; a case may take longer than the default 5 s.
    testTimeout: 30000,
    // At most 4 workers outside CI, so parallel agent sessions do not fill the memory (#1807, test/helpers/max-workers.ts).
    maxWorkers: maxWorkers(),
    hookTimeout: 30000,
    // pwsh crashes at startup when parallel test files share its cache directory: one directory per worker slot.
    globalSetup: ["test/helpers/pwsh-cache-global.ts"],
    environment: "node",
    // Node 25+ defines a `localStorage` global that is undefined without `--localstorage-file`, and a
    // jsdom spec does not replace an existing global. Without Node's one, jsdom provides it.
    execArgv: ["--no-experimental-webstorage"],
    // helix-ui is partially compiled: the services SettingsService injects need the JIT compiler in every test.
    setupFiles: ["src/test-setup.ts", "test/helpers/pwsh-cache.ts"],
  },
});
