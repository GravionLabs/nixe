import "@angular/localize/init";
import "@angular/compiler";

// A spec in jsdom gets the Angular test environment here, once; a spec in the node environment does
// not load the test platform. A spec configures its own testing module.
if (typeof document !== "undefined") {
  const { TestBed } = await import("@angular/core/testing");
  const { BrowserTestingModule, platformBrowserTesting } =
    await import("@angular/platform-browser/testing");
  TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting());
}
