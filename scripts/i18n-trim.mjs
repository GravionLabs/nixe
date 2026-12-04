// Runs after `ng extract-i18n`: removes the whitespace at the start and the end of every source
// message. The formatter wraps `<button i18n>` and `<ng-container i18n>` over several lines, which
// puts a space around the text; a translator should not see it (docs/frontend/i18n.md).
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

const file = resolve(import.meta.dirname, "../src/locale/messages.json");
const json = JSON.parse(readFileSync(file, "utf8"));
for (const [id, text] of Object.entries(json.translations)) json.translations[id] = text.trim();
writeFileSync(file, `${JSON.stringify(json, null, 2)}\n`);
