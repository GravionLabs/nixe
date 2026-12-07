// Hand-written stand-in for Highlightr (MPL-2.0, not vendored). It makes the same API calls
// as the real plugin: a post-processor for the preview and an editor command.
const { Plugin } = require("obsidian");

module.exports = class extends Plugin {
  async onload() {
    this.registerMarkdownPostProcessor((el) => {
      for (const code of el.querySelectorAll("pre code")) code.classList.add("highlightr");
    });
    this.addCommand({
      id: "highlight-selection",
      name: "Highlight selection",
      editorCallback: (editor) => {
        editor.replaceSelection(`==${editor.getSelection()}==`);
      },
    });
  }
};
