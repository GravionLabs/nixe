import { defineConfig } from "@playwright/test";

// The UI tests (#401) run against the browser build of the app with the fake backend (#400):
// `pnpm start:demo` serves it on port 1422. Chromium in a light and a dark project; the EPUB reader
// and the PDF tab in WebKit as well.
//
// The project `light` runs every test, `dark` (#2063) only those tagged `@theme`; with E2E_DARK_ALL set
// it runs every test as well, which the release does (release.yml) before it publishes anything.
// Tag a new test `@theme` when its result depends on the theme of the project: it reads a color that the
// theme sets, or compares something that differs between light and dark. A test that switches the theme
// itself needs no tag.
const URL = "http://localhost:1422";

export default defineConfig({
  testDir: "e2e",
  testMatch: "**/*.e2e.ts",
  fullyParallel: true,
  // A hang ends here and names the running tests, before the 10 minutes of the CI job.
  globalTimeout: process.env["CI"] ? 8 * 60_000 : undefined,
  forbidOnly: !!process.env["CI"],
  retries: process.env["CI"] ? 1 : 0,
  // The JSON report names the tests that passed only on the retry (scripts/report-flaky-e2e.mts).
  reporter: process.env["CI"]
    ? [["list"], ["html", { open: "never" }], ["json", { outputFile: "test-results/report.json" }]]
    : "list",
  outputDir: "test-results",
  use: {
    baseURL: URL,
    // A trace of every test costs about a quarter of the run: in CI only the retry of a failed test records one.
    trace: process.env["CI"] ? "on-first-retry" : "retain-on-failure",
    reducedMotion: "reduce",
    viewport: { width: 1280, height: 800 },
  },
  projects: [
    { name: "light", use: { browserName: "chromium", colorScheme: "light" } },
    {
      name: "dark",
      grep: process.env["E2E_DARK_ALL"] ? /(?:)/ : /@theme/,
      use: { browserName: "chromium", colorScheme: "dark" },
    },
    // The WebKit of Playwright 1.65.1 delivers no events to the book frame (#615): the reader is checked there as well, and
    // PDF.js, which runs in WebKitGTK on Linux (#833).
    { name: "webkit", testMatch: /(epub|pdf)\.e2e\.ts$/, use: { browserName: "webkit" } },
  ],
  webServer: {
    command: "pnpm start:demo",
    url: URL,
    reuseExistingServer: !process.env["CI"],
    timeout: 180_000,
    // `ng serve` outlives the default SIGKILL of the shell around it and keeps Playwright from exiting.
    gracefulShutdown: { signal: "SIGTERM", timeout: 5_000 },
  },
});
