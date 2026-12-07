// Hand-written stand-in for Obsidian Charts (AGPL-3.0, not vendored). It makes the same
// API calls as the real plugin for a `chart` code block and its insert command.
const { Plugin, parseYaml } = require("obsidian");

module.exports = class extends Plugin {
  async onload() {
    this.registerMarkdownCodeBlockProcessor("chart", (source, el) => {
      const config = parseYaml(source) || {};
      el.textContent = `chart:${config.type ?? "line"}`;
    });
    this.addCommand({
      id: "insert-chart",
      name: "Insert chart",
      editorCallback: (editor) => {
        editor.replaceSelection("```chart\ntype: line\n```");
      },
    });
  }
};
