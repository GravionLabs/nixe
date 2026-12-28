// @vitest-environment node
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, describe, expect, it } from "vitest";

/** #1630: texts that are marked neither with `i18n` nor with `$localize`. */
const root = resolve(__dirname, "../..");
const script = join(root, "scripts/ratchets/check-i18n-unmarked-ratchet.mts");
const helper = join(root, ".agents/skills/ratchet/scripts/baseline.mts");

interface Ratchet {
  countTemplate: (source: string) => number;
  countTypeScript: (source: string) => number;
}
const load = async (): Promise<Ratchet> =>
  (await import(/* @vite-ignore */ pathToFileURL(script).href)) as Ratchet;

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("i18n-unmarked: templates", () => {
  it.each([
    ["a text node", "<p>Save the note</p>", 1],
    ["the three attributes", '<input title="Name" aria-label="Name" placeholder="Name" />', 3],
    ["literals of expressions", "<b [attr.title]=\"x ? 'Close it' : 'Open it'\"></b>", 2],
    ["literals of an interpolation", "<b>{{ busy ? 'Saving' : 'Save' }}</b>", 2],
    ["text inside a control flow block", "@if (a) { <p>Nothing here</p> }", 1],
    ["words around an interpolation", '<p title="Open {{ name }}">{{ name }}</p>', 1],
    ["marked text, also nested", '<div i18n="@@a.b"><span>One</span> two</div>', 0],
    ["a marked attribute", '<input title="Name" i18n-title="@@a.b" />', 0],
    ["values, symbols and keys", "<p>{{ count() }} · ×</p><b [title]=\"mode === 'idle'\"></b>", 0],
    ["an empty template", "", 0],
  ])("counts %s", async (_, template, expected) => {
    const { countTemplate } = await load();
    expect(countTemplate(template)).toBe(expected);
  });

  it("fails on a template it cannot read", async () => {
    const { countTemplate } = await load();
    expect(() => countTemplate("<div></span>")).toThrow(/span/);
  });
});

describe("i18n-unmarked: TypeScript", () => {
  it.each([
    ["sink keys", 'add({ summary: "Note saved", label: ok ? "Yes" : "No" });', 3],
    ["a signal of the UI", "this.tabs.notice.set(`Copied ${n} lines.`);", 1],
    ["a message variable", 'const message = "Not changed: " + reason;', 1],
    ["DOM sinks", 'b.title = "Copy"; b.setAttribute("aria-label", "Copy");', 2],
    ["sink calls", 'this.notify.emit("Not opened"); confirm("Delete it?");', 2],
    ["$localize", "add({ summary: $localize`:@@a.b:Note saved` });", 0],
    ["ids, states and other keys", 'f({ label: "file.name", id: "Some id", detail: "today" });', 0],
    ["calls that are no sink", 'this.sort.set("Title"); log.info("Note saved");', 0],
  ])("counts %s", async (_, source, expected) => {
    const { countTypeScript } = await load();
    expect(countTypeScript(source)).toBe(expected);
  });
});

describe("i18n-unmarked: texts that must not be translated (#1997)", () => {
  it.each([
    ["product names", "<h1>Nixe</h1><p title='GitHub'></p>", 0],
    ["the letter sample", "<span>Aa</span>", 0],
    ["a path", '<span class="path">.nixe/config.json</span>', 0],
    ["a path around an interpolation", "<span>profiles/{{ id }}/profile.json</span>", 0],
    ["words with a product name", "<p>Open Nixe</p>", 1],
    ["words with a file name", "<p>Edit config.json</p>", 1],
    ["a literal next to a path", "<span>a.md {{ x ? 'Saved' : '' }}</span>", 1],
    ["a date format with tokens", "<span>gggg-[W]ww</span>", 0],
    ["a date format YYYY-MM", "<span>YYYY-MM</span>", 0],
    ["a literal next to a date format", "<span>gggg-[W]ww {{ x ? 'Saved' : '' }}</span>", 1],
  ])("handles %s in a template", async (_, template, expected) => {
    const { countTemplate } = await load();
    expect(countTemplate(template)).toBe(expected);
  });

  it.each([
    ["a product name", 'const section = { title: "GitHub" };', 0],
    [
      "font lists",
      'f({ placeholder: "Inter, sans-serif" }, { placeholder: "A B, monospace" });',
      0,
    ],
    ["a list of file names", 'f({ placeholder: "CLAUDE.md, AGENTS.md" });', 0],
    ["a date format", 'f({ placeholder: "Mmm DD, YYYY" }, { placeholder: "YYYY-MM-DD" });', 0],
    ["YAML for a file", "f({ text: `${a}views:${eol}  - type: table${eol}` });", 0],
    ["words that are no font list", 'f({ label: "Choose a font, then save" });', 1],
    ["words that only start like YAML", 'f({ label: "Note: save it" });', 1],
  ])("handles %s in TypeScript", async (_, source, expected) => {
    const { countTypeScript } = await load();
    expect(countTypeScript(source)).toBe(expected);
  });
});

describe("i18n-unmarked: the ratchet", () => {
  it("reports a new unmarked text of a probe file, not one of a spec", () => {
    const dir = mkdtempSync(join(tmpdir(), "nixe-i18n-ratchet-"));
    dirs.push(dir);
    const write = (file: string, content: string) => {
      mkdirSync(dirname(join(dir, file)), { recursive: true });
      writeFileSync(join(dir, file), content);
    };
    const run = (...flags: string[]) => {
      const r = spawnSync(process.execPath, [script, ...flags], {
        cwd: dir,
        encoding: "utf8",
        env: { ...process.env, RATCHET_BASELINE_HELPER: helper, RATCHET_BASE: "" },
      });
      return { status: r.status, output: `${r.stdout}${r.stderr}` };
    };
    write("src/app/probe.component.html", "<p>Old text</p>");
    write("src/app/probe.component.spec.ts", 'const title = "In a spec";');
    expect(run("--init").status).toBe(0);
    const baseline = join(dir, "scripts/ratchets/baselines/i18n-unmarked.json");
    expect(JSON.parse(readFileSync(baseline, "utf8"))).toEqual({
      "src/app/probe.component.html": 1,
    });

    write("src/app/probe.component.ts", 'export const item = { label: "New text" };');
    const r = run();
    expect(r.status).toBe(1);
    expect(r.output).toContain("+ src/app/probe.component.ts");
  });
});
