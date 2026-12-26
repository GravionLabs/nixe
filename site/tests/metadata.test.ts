import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const site = join(import.meta.dirname, "..");
const URL_ROOT = "https://gravionlabs.github.io/nixe";

// Builds the site as the workflow does, apart from `dist`.
describe("the built site", () => {
  let out: string;
  const read = (file: string) => readFileSync(join(out, file), "utf8");

  beforeAll(() => {
    // Vitest sets BASE_URL, which would replace the one of the built pages.
    const { BASE_URL: _vitest, ...env } = process.env;
    out = mkdtempSync(join(tmpdir(), "nixe-site-"));
    execFileSync(process.execPath, [join(site, "node_modules/astro/bin/astro.mjs"), "build", "--outDir", out], {
      cwd: site,
      env: { ...env, SITE_BASE: "/nixe/", NODE_ENV: "production" },
      stdio: "pipe",
    });
  }, 120_000);

  afterAll(() => rmSync(out, { recursive: true, force: true }));

  it("names the social preview, a picture that exists, as og:image and twitter:image on every page", () => {
    const pages = readdirSync(out, { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".html"));
    expect(pages).toContain("index.html");
    for (const file of pages) {
      expect(read(file), file).toContain(`<meta property="og:image" content="${URL_ROOT}/social-preview.png"`);
      expect(read(file), file).toContain(`<meta name="twitter:image" content="${URL_ROOT}/social-preview.png"`);
      expect(read(file), file).toContain('<meta name="twitter:card" content="summary_large_image"');
    }
    expect(existsSync(join(out, "social-preview.png"))).toBe(true);
  });

  it.each([
    ["index.html", "/"],
    ["download.html", "/download"],
    ["guide/index.html", "/guide/"],
    ["guide/editor.html", "/guide/editor"],
    ["guide/skills/index.html", "/guide/skills/"],
    ["guide/skills/vault.html", "/guide/skills/vault"],
  ])("gives %s its published address as canonical and og:url", (file, path) => {
    expect(read(file)).toContain(`<link rel="canonical" href="${URL_ROOT}${path}"`);
    expect(read(file)).toContain(`<meta property="og:url" content="${URL_ROOT}${path}"`);
  });

  it("has a sitemap of the published addresses", () => {
    expect(read("sitemap-index.xml")).toContain(`<loc>${URL_ROOT}/sitemap-0.xml</loc>`);
    const urls = [...read("sitemap-0.xml").matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
    for (const path of ["/", "/download", "/guide/editor"]) expect(urls).toContain(`${URL_ROOT}${path}`);
    expect(urls.filter((u) => u?.includes(".html") || u?.includes("404"))).toEqual([]);
  });
});
