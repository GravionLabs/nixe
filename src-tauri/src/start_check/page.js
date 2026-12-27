// The page side of the start check (`start_check.rs`), injected only into a run with
// `NIXE_START_E2E`: it runs before the scripts of the page, so no CSP violation is missed.
(() => {
  const EVENT = "nixe-start-check";
  const TICK_MS = 250;
  /** The note counts as rendered once its text stayed the same this long. */
  const SETTLE_MS = 2000;
  /** The report goes out after this time also without a rendered note. */
  const DEADLINE_MS = 60_000;
  const violations = [];
  document.addEventListener("securitypolicyviolation", (event) => {
    const at = event.sourceFile ? ` (${event.sourceFile}:${event.lineNumber}:${event.columnNumber})` : "";
    violations.push(
      `${event.effectiveDirective} blocked ${event.blockedURI || "an inline source"}${at}`,
    );
  });
  /** The text of the note on screen: the editor (live preview, source) or the reading view. */
  const noteText = () => {
    for (const note of document.querySelectorAll(
      "app-editor .cm-content, app-viewer .markdown-body",
    )) {
      if (note.getClientRects().length > 0 && note.innerText.trim() !== "") return note.innerText;
    }
    return "";
  };
  const started = Date.now();
  let text = "";
  let since = started;
  const timer = setInterval(() => {
    const now = Date.now();
    const current = noteText();
    if (current !== text) {
      text = current;
      since = now;
    }
    const settled = text !== "" && now - since >= SETTLE_MS;
    if (!settled && now - started < DEADLINE_MS) return;
    clearInterval(timer);
    void window.__TAURI_INTERNALS__.invoke("plugin:event|emit", {
      event: EVENT,
      payload: { text, violations },
    });
  }, TICK_MS);
})();
