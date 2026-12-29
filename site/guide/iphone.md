# Nixe on the iPhone

Take your vault along: read and write your notes on the iPhone, and let Git carry them to and from your computer. The vault has to be on GitHub for that; see [Git sync](./git-sync).

<Screenshot src="phone-editor-dark.png" light="phone-editor-light.png" alt="A note on a phone: the top bar with the menu, the sync state and the camera, the note with a table and a callout, and the note bar at the bottom" caption="A note in the phone layout (demo vault, follows the site theme)." />

## Install

Nixe for the iPhone is in testing and comes through TestFlight, Apple's app for test versions.

1. Install [TestFlight](https://apps.apple.com/app/testflight/id899247664) from the App Store.
2. Open the invitation to Nixe and accept it.
3. Install Nixe from TestFlight. New test versions are offered there too.

## The first start

The start page shows **Clone vault**, **Open file** and the **Vaults in Documents** of the phone. With none yet, it says *No vaults yet. Clone a vault to start.*

1. Tap **Clone vault**.
2. Paste the address of the repository. It starts with `https://github.com/`.
3. Tap **Clone**. Nixe puts the vault into its own folder on the phone, named like the repository.

From then on Nixe opens with the last vault.

### Sign in

A private repository needs a sign-in first. Nixe asks when it needs it:

1. Tap **Sign in with GitHub**. Nixe shows a code: *Enter this code in the browser*.
2. Enter the code on the GitHub page that opens, and allow access.

Or paste a [personal access token](https://github.com/settings/tokens) and tap **Save token**. Nixe keeps it in the keychain of the iPhone, never in the vault.

## Find your way around

The menu at the top left opens the drawer. It switches between the files, the search, the bookmarks, the tasks, the [tags](./tags) and the bases of the vault, and in a vault under Git also *Git* and the history of the note. At its foot are the **Sync** row with the result of the last sync and **Settings**. Every other command is in the command palette, in the **…** menu of the bar below the note.

A long press on a file or folder opens its menu. **Move to…** there moves it into another folder, which you pick from a list that narrows as you type.

<Screenshot src="phone-drawer-dark.png" light="phone-drawer-light.png" alt="The open drawer: the vault name, the row of views, the file tree and at the foot the Sync row and Settings" caption="The drawer (demo vault, follows the site theme)." />

The bar below the note switches the view mode. It also opens the note sheet, with the outline, the links and the properties of the note, and the number of open tabs opens the tab overview.

<Screenshot src="phone-note-sheet-dark.png" light="phone-note-sheet-light.png" alt="The note sheet over a note, on the page Links with the backlinks and outgoing links" caption="The note sheet with the links of the note (demo vault, follows the site theme)." />

## Sync

Turn it on once: **Settings → Sync & Tools → Sync**, then switch on **Sync automatically**, **Sync when the window gets focus** and **Sync when quitting**. On the iPhone these mean:

| When | What happens |
|---|---|
| You open the vault or come back to the app | A sync starts after 5 seconds without typing |
| You leave the app | The open notes are saved and a sync starts at once |

iOS gives an app in the background little time and may stop it in the middle of a sync. Nothing is lost: the next sync finishes the job. So before you put the phone away after a lot of writing, wait a moment in the app, or open it again briefly later.

A note that changed on the phone and on the computer is handled [as on the desktop](./git-sync#when-a-note-changed-on-two-computers): both versions are kept.

### The sync sheet

In a vault with Git the top bar shows the sync state as an icon. Tap it for the sheet: the state, the last sync, **Sync now** and the notes the last sync changed. After a conflict the sheet lists the files concerned, and you keep this version or the other one.

## Photos into the inbox

Tap the camera in the top bar, or **Photo to inbox** in the drawer. Take a photo or pick several from your library. Nixe writes them into the `Inbox` of your vault, and they reach the computer with the next sync, where `/vault-inbox` [files them](./school#the-week).

## Your files in the Files app

The vaults are in the Files app under **On My iPhone → Nixe**.

## Save a web page

1. In Safari, or any app that shares a web address, tap **Share**.
2. Choose **Nixe**.

The next time Nixe opens, the page becomes a [link note](./web-links) in the open vault, with its title, its description and its text, and the note opens. Without a connection the note keeps the address and the title the sharing app gave. A page saved already is not saved twice.

## What the iPhone cannot do

| On the desktop | On the iPhone |
|---|---|
| [Terminal](./terminal), [agent scripts](./agent-scripts) and [skills](./skills/) | Not there. Run them on the computer; the results arrive with the sync |
| **Open folder**, **New vault** | Not there: iOS has no folder picker. Clone a vault instead |
| A vault anywhere on the disk | Only in the folder of Nixe, not in iCloud Drive or the folder of another app |
| Saved pages with a screenshot, PDF and HTML copy | The text of the page only |
| Sync on a timer, also in the background | On the timer only while the app is open, and when you open or leave it |
| Check for updates | TestFlight offers new versions |
| A log file for bug reports | **Settings** → **About** → **Show log**, **Copy log** or **Share log** (the last 500 lines) |

**Share log** opens the share sheet of iOS, so you can hand the log to Mail, a messenger or the Files app. Nothing is sent until you choose where; closing the sheet does nothing.

The version is under **Settings → General → About**.

## When something goes wrong

| What you see | What to do |
|---|---|
| The address is refused | Use the address that starts with `https://` |
| "GitHub rejected the token" | It has expired or lacks access to this repository. Make a new one, or sign in |
| Changes from the computer do not arrive | Turn on automatic sync, see [Sync](#sync), then leave the app and open it again |
| A shared page has no text | It could not be fetched; the note keeps the address |
