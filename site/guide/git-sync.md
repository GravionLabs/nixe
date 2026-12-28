# Git sync

Nixe keeps your vault in a Git repository on GitHub. You get a backup, the same notes on every computer and the history of every note. You don't need to know Git.

<Screenshot src="git-dark.png" light="git-light.png" alt="The Git view in the sidebar: two changes that are not saved yet, a field for what you changed, the button Save and sync, and a suggestion to review" caption="The Git view (demo vault)." />

## Get a vault that is already on GitHub

1. Run **Clone vault…**
2. Paste the address of the repository. It starts with `https://github.com/`.
3. Choose the folder to put it in, and clone.

For a private repository Nixe asks you to sign in or to enter an access token.

## Put a new vault on GitHub

1. [Create a new, **empty** repository](https://github.com/new) on GitHub. Make it private unless everyone may read your notes.
2. Paste its address into **Git remote** when you [create the vault](./create-a-vault).

   For a vault that is under Git already, connect it in the [terminal](./terminal):

   ```bash
   git remote add origin https://github.com/you/notes.git
   ```

3. Open **Git** in the activity bar and press **Sync now**.

## Sign in

Nixe asks when it first needs to. You can also enter a [personal access token](https://github.com/settings/tokens) under **Settings → Sync & Tools → Sync**. It needs read and write access to the contents of your repository. Nixe keeps it in the keychain of your system, never in the vault.

## Sync

- **By hand:** `Ctrl/Cmd+Shift+S`, or **Sync** in the status bar.
- **With a message:** in the Git view, untick what should wait, say what you changed and press **Save and sync**.
- **Automatically:** turn on **Sync automatically** in the settings.

<Screenshot src="settings-sync-dark.png" light="settings-sync-light.png" alt="The Sync page of the settings with the section Automatic sync: the switch Sync automatically, the minutes, and the switches for syncing when the window gets focus and when quitting" caption="Automatic sync is off until you turn it on." />

For two computers, these settings work well:

| Setting | Value |
|---|---|
| Sync automatically | On |
| Sync every (minutes) | 10 |
| Sync when the window gets focus | On |
| Sync when quitting | On |

Nixe waits until you pause typing before it syncs.

## When a note changed on two computers

Nothing is lost. If the changes cannot be combined, the version from GitHub stays in the note and yours is saved next to it, for example `Ideas (conflict 2026-12-09 laptop).md`. A bar above the note offers:

- **Merge**: choose for each change, then save
- **Keep this one** or **Keep the other**: the copy goes to the trash of the vault

## What is not synced

The `.gitignore` of the vault says what stays on your computer, such as the trash. If an entry is missing, the Git view offers **Add to .gitignore**.

Git keeps every version of a file forever. Keep large videos and originals outside the vault.

## Behind a proxy

In a company or school network, Nixe finds the proxy by itself from:

- your Git configuration (`http.proxy`), for example after `git config --global http.proxy http://proxy.example:8080`
- the environment variable `HTTPS_PROXY`; `NO_PROXY` names hosts that are reached directly

There is no setting for it in Nixe. An app started from the Dock or the Start menu may not see environment variables, so the Git configuration is the safer choice.

Not supported: a proxy that needs a login, a SOCKS proxy, a PAC file and the proxy set in your system settings. The [sign-in](#sign-in) also reads `ALL_PROXY` and `HTTP_PROXY` when the two sources above name no proxy.

## When something goes wrong

| What you see | What to do |
|---|---|
| "No access token stored yet" | [Sign in](#sign-in) |
| "The proxy … did not let the connection through" | Check the proxy address in your Git configuration or `HTTPS_PROXY`, see [Behind a proxy](#behind-a-proxy) |
| The token is rejected | It has expired or lacks access to this repository. Make a new one |
| **Sync now** is disabled | The vault has no remote: [connect one](#put-a-new-vault-on-github) |
| There is no Git view | The folder is no Git repository. Run `git init` in it |
| An address with `git@` is refused | Use the address that starts with `https://` |
