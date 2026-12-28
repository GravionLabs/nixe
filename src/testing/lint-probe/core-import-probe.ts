// Deliberate violation for src/testing/lint-probe.spec.ts: the override of `src/app/core/` in
// .oxlintrc.json also names this file.
import { TOOLBAR_MENU } from "../../app/features/toolbar/toolbar-commands";

export const groups = TOOLBAR_MENU.length;
