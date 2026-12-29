// Runs the skills CLI that npx installed on the vault `NIXE_SKILLS_VAULT`. npx itself runs outside the
// vault, where no `node_modules/.bin` and no `.npmrc` of the vault count; only the CLI works in it.
"use strict";
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const vault = process.env.NIXE_SKILLS_VAULT;
const pathKey = Object.keys(process.env).find((key) => key.toUpperCase() === "PATH") ?? "PATH";
// A relative entry would mean a folder of the vault once the CLI runs there.
const dirs = (process.env[pathKey] ?? "").split(path.delimiter).filter((dir) => path.isAbsolute(dir));

/** The start file of the package `skills` next to a `.bin` folder of the PATH; npx puts its own first. */
function findCli() {
  for (const dir of dirs) {
    if (path.basename(dir) !== ".bin") continue;
    const folder = path.join(dir, "..", "skills");
    let manifest;
    try {
      manifest = JSON.parse(fs.readFileSync(path.join(folder, "package.json"), "utf8"));
    } catch {
      continue;
    }
    const bin = typeof manifest.bin === "string" ? manifest.bin : manifest.bin?.skills;
    if (bin) return fs.realpathSync(path.join(folder, bin));
  }
  return undefined;
}

const cli = findCli();
if (!vault || !cli) {
  console.error(vault ? "npx did not install the package skills" : "NIXE_SKILLS_VAULT is not set");
  process.exitCode = 1;
} else {
  process.env[pathKey] = dirs.join(path.delimiter);
  process.env.PWD = vault;
  process.chdir(vault);
  process.argv = [process.argv[0], cli, ...process.argv.slice(2)];
  import(pathToFileURL(cli).href).catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}
