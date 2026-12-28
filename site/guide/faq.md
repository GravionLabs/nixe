# Questions and answers

Short answers to what people ask most, with links to the pages that say more.

<Screenshot src="settings-appearance-dark.png" light="settings-appearance-light.png" alt="The settings tab: on the left the groups Appearance & Behavior, Editor, Vault, Sync & Tools and General with the pages Language and About, on the right the page Appearance" caption="Most answers start in the settings: Ctrl/Cmd+, opens them." />

## Your notes

### Where are my notes?

In the folder you opened or created, as plain Markdown files (`.md`), one per note. You can open them with any text editor, back them up like any folder, and take them to another app. Nixe keeps its search index and caches elsewhere, in the data folder of the app, so the vault stays clean.

### Does Nixe change my files?

Only the notes you edit, and only when you edit them. Besides that it writes the folder `.nixe/` (the settings of the vault) and, with [Git sync](./git-sync), the Git data. It never writes into Obsidian's `.obsidian/` folder. When you rename or move a note, Nixe lists the notes whose links it will update and asks first.

### Can I use Nixe and Obsidian on the same vault?

Yes. See [Coming from Obsidian](./obsidian).

### How large can a vault be?

There is no set limit. Search stays fast on thousands of notes, and the [graph](./graph) has been measured with 5000 notes. What grows is the Git history: Git keeps every version of every file. Nixe warns in the Git view when the repository passes 500 MB and lists the largest attachments; change the limit under **Settings → Sync & Tools → Sync → Warn when the repository exceeds (MB)**. Keep videos and large originals outside the vault.

## Cost, accounts and AI

### What does it cost, and do I need an account?

Nixe has no account and no subscription. Download it from the [download page](../download). You need a GitHub account only to [sync](./git-sync).

### Do I need AI?

No. Notes, links, search, bases, tasks, sync and the readers work without any AI. AI comes in only when you start an agent: in the [terminal](./terminal), with a [skill](./skills/) or with an [agent script](./agent-scripts). The agent has its own account and terms, and it sends what it reads to its provider. Nixe itself stores no key.

### Which agents work?

Skills run in Claude Code, GitHub Copilot CLI, OpenCode and Codex; choose yours under **Settings → Vault → Vault → Agent for skills**. Codex calls a skill with `$name` instead of `/name`. Agent scripts need Claude Code. In the terminal you can run any agent you have installed.

### Does Nixe work offline?

Yes. Only these need the internet: syncing, saving a [web page](./web-links), checking for updates and an AI agent. Sync catches up the next time you are online.

## Computers and phones

### Is there a difference between Windows, macOS and Linux?

The app is the same. The differences are small:

| | Windows | macOS | Linux |
|---|---|---|---|
| Installer | `.exe` or `.msi` | `.dmg` (Apple Silicon or Intel) | `.AppImage`, `.deb` or `.rpm` |
| Check for updates | **Help** menu | **Nixe** menu | **Help** menu |
| The `nixe` command | see [Command line](./command-line) | **Nixe → Install Command Line Tool…** | see [Command line](./command-line) |

Tokens are kept in the keychain of each system.

### Is there a phone app?

Yes. For Android there is a signed APK to install by hand, not from an app store: see [Nixe on Android](./android). For the iPhone the app is in testing: see [Nixe on the iPhone](./iphone). Phones do less than the desktop; both pages list what is missing.

### How do I switch the app to German?

**Settings → General → Language**, choose **Deutsch** and press **Restart now**. **System** follows the language of the computer. The language of a new vault (its folders and templates) is chosen separately, when you [create it](./create-a-vault).

## Updates and downloads

### How do I update?

On Android, choose **Check for updates** under **Settings** → **About** and [install the APK of the newer release](./android#update) over the app; the iPhone gets new test versions from TestFlight. On the computer, run **Check for Updates…** from the **Help** menu (on macOS the **Nixe** menu), or click **Check for updates** at the right of the status bar. If there is a new version, choose **Install and restart**. Your open note is saved first. Nixe looks for updates only when you ask, never by itself.

### How do I know the download is genuine?

Each release has a file `SHA256SUMS` next to the installers. [Compare it](../download#verify-the-download) with your download. Updates inside the app are checked against a signature before they are installed.

## Problems

### Where do I report a bug?

On [GitHub Issues](https://github.com/GravionLabs/nixe/issues). Say what you did, what you expected and what happened, and add the log.

### How do I get the log for a bug report?

1. Run **Copy log** from the **Help** menu or the command palette (`Ctrl/Cmd+P`). It puts the last 500 lines on the clipboard.
2. Paste them into the issue.

**Show log** shows the log in a tab, **Reveal log folder** opens the folder of the file `nixe.log`. The log never holds a token, a password or the text of a note. For more detail, set **Settings → General → About → Log level** to `debug`, repeat what went wrong, and copy the log again.

| System | Log folder |
|---|---|
| Windows | `%LOCALAPPDATA%\dev.nixe.app\logs` |
| macOS | `~/Library/Logs/dev.nixe.app` |
| Linux | `~/.local/share/dev.nixe.app/logs` |

The Android and iPhone apps also write `nixe.log`, in their own storage. They have no Help menu and no log folder to open: use **Show log** or **Copy log** under **Settings** → **About**. On the iPhone and the iPad **Share log** there hands it to another app.

### A sync failed. What now?

See [Git sync: When something goes wrong](./git-sync#when-something-goes-wrong). Nothing is lost when two computers changed the same note: both versions are kept.
