# Terminal panel

A shell in the vault under the note, rendered with [xterm.js](https://xtermjs.org) 6
(`@xterm/xterm` with the addons `fit`, `webgl` and `unicode11`; the CSP in `tauri.conf.json` needs
no change for them).
The PTY lives in the Rust core (`terminal_open`, `terminal_open_skill`, `terminal_write`, `terminal_resize`,
`terminal_close`, `terminal_presets_installed`, see [../backend/tauri-commands.md](../backend/tauri-commands.md)); the decision is
[ADR 0006](../adr/0006-terminal-and-agent-panel.md). Desktop only.

## Parts

| Part | Role |
|---|---|
| `core/terminal/terminal.service.ts` | The commands `toggle-terminal` (shortcut `Mod+\``), `new-terminal-tab` and `close-terminal-tab` (need an open vault), the tab state (`tabs`, `activeKey`), the opt-in and its dialogs, the `available` and `open` signals, `hide()`, a `notice` for the toast. |
| `core/terminal/terminal-backend.ts` | `invoke` and `listen` wrappers for the commands (also `terminal_skill_check` and `terminal_open_skill` of a skill run) and the events `terminal-output-<id>` (base64 bytes) and `terminal-exit-<id>`. A spec replaces it by a fake. |
| `core/terminal/terminal-look.ts` | The font and colors of a terminal, read from the CSS variables ([Look](#look)). |
| `core/terminal/terminal-height.ts` | Pure height rules: default 240, minimum 80, the note keeps 160px, sanitising. |
| `features/terminal/terminal-panel-focus.ts` | Where the focus of the panel goes ([Behaviour](#behaviour), Focus). |
| `features/terminal/terminal-tabs.component.ts` | The tab list and its × buttons, with their keys ([Behaviour](#behaviour), Tab list keys). |
| `features/terminal/terminal-panel.component.ts` | The panel: its bar, one xterm with its addons and session per tab, the splitter on the top edge (`hx-splitter`, [Splitters](README.md#splitters)): drag it, or ↑/↓ (Shift for larger steps), Home and End. |

## Look

The terminal looks like the one of Poimen.

| What | How |
|---|---|
| Font | The computed value of `--nixe-font-mono` (setting *Code font*, themes, snippets), 13px. xterm measures cells outside CSS, so it never gets a `var()`. |
| Colors | Background, foreground, cursor, selection and the 16 ANSI colors are `--nixe-term-bg`, `-fg`, `-cursor`, `-selection-bg`, `-selection-fg` and `-ansi-0` to `-ansi-15` of `styles.scss`, with Poimen's values for light and dark. A theme or snippet overrides them ([../theming.md](../theming.md)). |
| Live changes | A `MutationObserver` on `<html>` (class, style) and `<head>` (the theme, snippet and settings styles) gives open terminals the new look and refits the shown one; the others are fitted when shown. |
| Renderer | WebGL, which draws block and box drawing characters itself, so they join. Without WebGL, and after a lost context, the terminal goes on with the DOM renderer, which draws them with the font. |
| Widths | Unicode 11: emoji and many symbols take two cells, as the agent CLIs count them. |
| Size | The padding (4px 8px, in the terminal background) is on a wrapper; xterm opens in an element without padding, so the fit addon counts only whole rows and columns that fit. A `ResizeObserver` on the area of the terminals refits. |

## Settings

Stored in `settings.json` (`SettingsService`), next to `sidebarVisible` and `panelWidth`:

| Key | Default | Meaning |
|---|---|---|
| `terminalEnabled` | `false` | The terminal is shown. The Rust core keeps its own answer ([access.md](../backend/access.md)) and refuses every command until it asked; a `true` it does not confirm is set back. |
| `terminalConfirmed` | `false` | The user confirmed once. |
| `terminalVisible` | `false` | The panel is shown; survives a restart. |
| `terminalHeight` | `240` | Height of the panel in px; survives a restart. |
| `terminalMainAgent` | `claude` | The main agent: the preset of the first tab and of the agent button of the toolbar (setting "Main agent", page Terminal); an unknown id is `claude`. The setting marks a preset whose CLI is not installed ("Copilot (not installed)"); it stays selectable, so the choice survives installing the CLI later. |
| `terminalOpenWith` | `agent` | What the first tab runs (setting "Open the terminal with", page Terminal): `agent` the main agent, `shell` the default shell as before #1361; anything else is `agent`. |

The setting "Enable terminal" (page Terminal, group Sync & Tools, of the settings) has the core ask natively each time
it is turned on, because a shell runs arbitrary code with the rights of the user. Declining
leaves it off and asks again next time. Turning it off hides the
panel and ends the session.

## Behaviour

- **Hide and show:** with the terminal on, `toggle-terminal` (`Mod+\``) shows or hides the panel.
  Three buttons do the same: "Hide terminal" (close icon) at the right end of the toolbar of the panel, the
  icon button "Show the terminal" of the status bar (only while the panel is hidden) and the toggle
  "Toggle terminal" of the toolbar, which shows the state (`aria-pressed`). Their tooltips show the
  shortcut, and each has it in `aria-keyshortcuts`. The status bar button exists whenever the terminal is supported
  and a vault is open (`TerminalService.offered`, #1788); with the terminal off a click asks to enable it, then shows
  the panel. The toolbar button exists only while the terminal is supported and enabled and a vault is open
  (`TerminalService.available`), and only when it is one of the chosen `toolbarCommands`. Hiding keeps the component mounted, so
  the tabs and their sessions live on and show unchanged. The visibility is stored
  (`terminalVisible`) and survives a restart.
- **Focus:** showing the panel, opening a tab and switching tabs put the focus into the shown terminal,
  after the render (a hidden panel has `display: none`, and the browser ignores a focus there; #1835).
  Moving through the tab list by key keeps the focus on the tabs.
  Hiding the panel and closing the last tab give the focus back to the note (`FocusService.focusNote()`)
  when it was in the panel, also before the command palette took it; a focus elsewhere stays. "Hide terminal" and the × of a tab leave the focus
  where it is on mouse down (WebKit would drop it to the page before the click).
- **Terminal off:** `toggle-terminal`, `new-terminal-tab`, `open-claude-in-vault` and
  `open-copilot-in-vault` (also "Update vault skills" and the vault setup) have the core show its
  native warning. After "Enable" the setting is saved and the action runs: the panel opens, with the
  new tab or the preset tab. Declining changes nothing and the next attempt asks again. While the
  question is open, a further trigger does nothing.
- **Missing agent CLI:** when the CLI of the `claude` or `copilot` preset is not installed, a tab with
  the default shell opens in the vault root instead, and a toast shows the install hint.
- **Tab row:** the tabs (title and ×) are on the left, the actions in a toolbar of their own on the right, set off by a line: the icon button "New terminal" (the terminal icon of Poimen), the split button of the main agent (`+ Claude`; one click opens it, its menu lists the other presets; the setting `terminalMainAgent` picks the main agent) and "Hide terminal". The active tab has a line below it; no action button sits among the tabs.
- **Tab list keys:** the tabs follow the tab pattern (`tablist`, `tab` with `aria-controls`, one `tabpanel` named by its tab per terminal). The list is one tab stop, the shown tab; the × of that tab is the next stop. The × buttons are siblings of the `tablist`, not its children, and a CSS subgrid places each after its tab.

  | Key on a tab | Effect |
  |---|---|
  | ← / → | Shows the previous or next tab (wraps) and focuses it. |
  | Home / End | Shows the first or last tab and focuses it. |
  | Enter, Space, click | Puts the focus into the terminal of the tab. |
  | Delete | Closes the tab. |

  After Delete, or the × used by keyboard or screen reader, the focus is on the next tab (the previous one for the last in the row), or in the note when no tab is left. Keys inside a terminal go to the shell.
- **Agent icons:** an agent tab (preset `claude` or `copilot`, and the presets `skills-update` and `claude-vault-setup` that Claude runs) shows its Lucide icon before the title (`asterisk` for Claude, `plane` for Copilot; 16 px, `currentColor`, `aria-hidden`; the title stays the name). The agent button and each entry of its menu show the icon of their agent (classes `nixe-icon-asterisk` and `nixe-icon-plane` in `styles.scss`, because the split button and the menu take icon classes only). A shell tab has no icon. The path data is in `core/terminal/terminal-icons.ts`, the icon names in `terminal-presets.ts` (`icon`); the same icons as poimen.
- **Tabs:** `new-terminal-tab` (or the "New terminal" button) opens a tab with its own session and shows the panel; switching keeps the output of every tab (each has its own xterm, the others are hidden). Closing a tab (`close-terminal-tab` or its ×) ends only its session; hiding the panel ends none. Closing the last tab leaves the panel open and empty with a "New terminal" button. Turning the terminal off or opening another vault ends all sessions and forgets the tabs.
- **First tab (#1361):** showing the panel without a tab (the first show in a vault, or `Mod+\`` after the last tab was closed and the panel hidden) opens the first tab (`TerminalService.seed()`). It runs the main agent: `terminalMainAgent` when its CLI is installed, else the first installed preset in the order of `TERMINAL_PRESETS` (Claude, Copilot), else the default shell, without the install-hint toast (the user did not ask for an agent; `firstTabPreset` in `terminal-presets.ts`). The installed CLIs are asked with one call, `terminal_presets_installed`, once per such show; a failed call counts as none. The answer is kept in `TerminalService.installedPresets` for the app session and asked again when the settings open (`SettingsPageService.open`), for the "not installed" mark. With `terminalOpenWith` = `shell` the first tab is the shell and nothing is asked. A tab opened while the check runs (or another vault) cancels the first tab. "New terminal" still opens a shell, and the split button opens the agent it names. The demo answers that no CLI is installed, because it starts no agent: its first tab is the echoing shell.
- **Skill tab:** `TerminalService.openSkill({ agent, skill, args })` ([Run a skill](#run-a-skill)) opens a tab titled with the skill name whose first session is `terminal_open_skill`; when it has ended, a key starts the default shell, not the skill again.
- **Session:** a tab's session starts when the tab is first shown, in the vault root, with the size of the
  terminal. Input goes to `terminal_write`; the panel and the window resize the PTY through the fit
  addon. When the shell ends, the core reaps it, the panel closes the session and a key starts a new one. A session belongs to its vault: opening another
  vault ends it, and the next one starts there. Closing the app closes all sessions (Rust).
- **iOS:** there is no process spawning. `TerminalService.supported` is false, so the command is not
  registered, the setting is not listed and the panel is not rendered.
- **Files an agent changes:** no new policy, the file watcher and `DocumentService` handle it (see
  [editor.md](editor.md)).

## Note reference

The command `insert-note-reference` ("Reference the note in the terminal", group View, `Mod+Alt+R`, `core/commands/terminal.commands.ts`, #1362) writes `@<vault-relative path> ` of the note of the active editor tab (a tab whose `view()` is null, in reading, live preview and source mode alike) into the active terminal tab: a trailing space, no Enter. Claude Code, Copilot CLI and Codex resolve `@<path>` relative to their working directory, the vault root. The entry "Reference in terminal" in the context menu of a file in the file tree (`SidebarComponent`) and of an editor tab (`WorkspaceComponent`, action `reference`) does the same for that file. Without a note, for a file outside the vault, with the terminal off and on iOS the command is disabled and the entries are absent (`TerminalService.canReference`); on iOS the command is not registered.

| Part | Role |
|---|---|
| `core/terminal/note-reference.ts` | `noteReference(relative)`: `@path `, or `@"path" ` with `"` and `\` escaped when the path has whitespace, a quote, a backslash or one of `` $&\|;<>(){}[]*?!#, ``. `vaultRelative(root, file)`: the path below the vault root, with `/`. |
| `TerminalService.insertText(text)` | Shows the panel, takes the active tab, or with none opens the first tab as [Behaviour](#behaviour) says (the main agent) and waits for it. The text waits in `pendingInput` (by tab key) until the panel types it; closing the tab or another vault drops it. |
| `TerminalPanelComponent.deliver()` | Gives the shown tab the focus at once and types the text with `term.paste` once the session is ready: xterm sends it as a bracketed paste (`ESC[200~ … ESC[201~`) when the program enabled that mode, else as typed bytes, through `onData` and `terminal_write`. Ready ("settled") means the output of the new session has been quiet for 300 ms (`QUIET_MS`), for an agent or skill tab also that the program enabled bracketed paste; after 8 s (`SETTLE_FALLBACK_MS`) it is ready anyway. |
| `attachCustomKeyEventHandler` | xterm hands a key that is the binding of `insert-note-reference` (also a rebinding) to the app instead of the shell, so the shortcut works with the focus in the terminal and nothing reaches the PTY. |

Checked by hand on 2026-12-10 with Claude Code and GitHub Copilot CLI in a PTY: both enable bracketed paste, and the pasted `@docs/frontend/terminal.md ` and `@"Folder/My note.md" ` appear in their input as typed text; neither opens its file picker for each character. Whether each agent then reads a quoted path was not checked (that needs a sent prompt); Codex was not installed.

## Update vault skills

A vault with a `skills-lock.json` offers the command "Update vault
skills" in the palette and a button on the page Vault of the settings (`core/workspace/vault-skills.service.ts`).
It opens a terminal tab that runs `skills update -y` on the vault through npx (the Rust preset `skills-update`),
so the output and a failure are visible. Without `npx` on the PATH no tab opens (also no shell
instead) and a message names Node.js; the same holds for a missing Claude at the vault setup. With the
terminal off the usual dialog asks to enable it. When the process has ended,
Nixe asks whether to start `/vault-setup update` (it updates the core rules of `CLAUDE.md`) with
Claude in a new tab (the preset `claude-vault-setup`). Nixe commits nothing: the changed files are
ordinary changes of the Git view.

A vault whose lock still names the old source `GravionLabs/skills` for a vault skill (`vault-*`;
`VaultSkillsService` reads the lock) has a `vault-setup` that does not know the move to
GravionLabs/nixe ([ADR 0017](../adr/0017-the-vault-skills-live-in-this-repository.md)). The tab then
runs `skills add GravionLabs/nixe --skill vault-setup -y` (the Rust preset `vault-setup-install`)
instead of `skills update -y`, and the question names the move; on yes `/vault-setup update`
starts as above and moves the other skills. An unreadable lock counts as the new source.

These two and the install of the skills of a new vault (`skills-add:`) never start npx in the vault:
there it would prefer a program of `node_modules/.bin` and read the `.npmrc`, files that a shared
vault can bring. `src-tauri/src/terminal/skills_cli.rs` starts
`npx --package=skills -- node run-skills.cjs …` in the folder `skills-cli` of the app data directory;
`run-skills.cjs` changes to the vault (`NIXE_SKILLS_VAULT`) and runs the package npx installed. A
`skills` installed globally or in the vault is not used; a registry in the `.npmrc` of the user still
counts. A vault that contains the app data directory (such as the home folder) is refused with a message.

## Run a skill

The run dialog of the Skills view and the palette command *Run skill…* ([vault-skills.md](../vault-skills.md#running-a-skill-1123))
call `TerminalService.openSkill({ agent, skill, args })` (`SkillStart` in `terminal-backend.ts`). With the terminal
off the usual dialog asks to enable it; declining opens nothing. The core checks the start first
(`terminal_skill_check`): a refused start rejects with its text (the install hint of an agent not on the `PATH`,
a name that is not a skill of the vault) and no tab opens, also no shell instead. Else a tab titled with the
skill name opens, and the panel starts its session with `terminal_open_skill(rows, cols, agent, skill, args)`:
the core builds the program and its arguments from the agent table (`terminal::skill_shell`) and starts it in
the vault root with the skill call as its initial prompt, one argv entry and no shell, e.g.
`claude "/vault-clip https://…"` or `codex "$vault-clip https://…"`. The frontend never sends a program or an
argument list. When the agent ends, a key in the tab starts the default shell; the skill does not run again.
