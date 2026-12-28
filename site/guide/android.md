# Nixe on Android

Take your vault along: read and write your notes on an Android phone, and let Git carry them to and from your computer. The vault has to be in a Git repository for that; see [Git sync](./git-sync).

<Screenshot src="phone-editor-dark.png" light="phone-editor-light.png" alt="A note on a phone: the top bar with the menu, the sync state and the camera, the note with a table and a callout, and the note bar at the bottom" caption="A note in the phone layout (demo vault, follows the site theme)." />

## Install

Nixe is in no app store. Each release has a signed APK for arm64 phones with Android 10 or later, `Nixe_<version>_android_arm64.apk`.

1. Download the APK from the [download page](../download).
2. Open it on the phone. Android asks you to allow installing unknown apps for the browser or file manager that opens it. Allow it for that app, then install.

Nixe needs a current Android System WebView. With an old one the app stays blank; update it in the Play Store.

## Verify the APK

On a computer, download the APK and `SHA256SUMS` of the same release into one folder.

1. Compare the checksum: `sha256sum -c SHA256SUMS --ignore-missing` (on macOS `shasum -a 256 -c SHA256SUMS --ignore-missing`).
2. Compare the signing certificate with `apksigner`, part of the Android SDK Build-Tools:

```bash
apksigner verify --print-certs Nixe_<version>_android_arm64.apk
```

The line `Signer #1 certificate SHA-256 digest` must show:

```text
859ca8dc5c8d8b214615e96d2ff67d494e09a79ce6622c1a07145b44a33a2652
```

An APK with another fingerprint does not come from a Nixe release.

## Update

The app does not update itself. To see whether there is a newer release, choose **Check for updates** under **Settings** → **About**; if there is one, **Download APK** links to it. Nixe looks only when you ask, never by itself. Install the APK of the newer release over the installed app, as above. Your vaults stay.

:::caution[Uninstalling deletes your vaults]
The vaults and the sign-in are in the app's own storage. Android does not back them up or copy them to a new phone. Sync before you uninstall Nixe or change phones.
:::

## The first start

1. Tap **Clone vault**.
2. Paste the HTTPS address of the repository.
3. Tap **Clone**. Nixe puts the vault into its own storage on the phone.

Android has no folder picker here, so **Open folder** is not offered. A private repository needs a sign-in: tap **Sign in with GitHub** and enter the code on the GitHub page, or paste a [personal access token](https://github.com/settings/tokens). Nixe keeps the token encrypted with a key of the Android Keystore, never in the vault.

## Find your way around

The menu at the top left opens the drawer with the files, the search, the bookmarks, the tasks, the [tags](./tags), the bases and, under Git, *Git* and the history of the note. The bar below the note switches the view mode and opens the note sheet (outline, links, properties) and the tab overview. A long press on a file or folder opens its menu; **Move to…** there moves it into another folder, which you pick from a list that narrows as you type.

<Screenshot src="phone-drawer-dark.png" light="phone-drawer-light.png" alt="The open drawer: the vault name, the row of views, the file tree and at the foot the Sync row and Settings" caption="The drawer (demo vault, follows the site theme)." />

The back button or gesture closes an open dialog, the drawer or a sheet, then leaves the settings or another view, then goes to the previous note.

## Sync

Turn it on once: **Settings → Sync & Tools → Sync**, then switch on **Sync automatically**, **Sync when the window gets focus** and **Sync when quitting**. A sync then starts when you open the vault or come back to the app, and when you leave it. There is no guaranteed sync in the background.

Tap the sync icon in the top bar for the sync sheet: the state, the last sync, **Sync now** and the notes the last sync changed. After a conflict it lists the files concerned, and you keep this version or the other one.

## Photos into the inbox

Tap the camera in the top bar, or **Photo to inbox** in the drawer, and choose **Take photo** or **Choose photos**. Nixe writes them into the `Inbox` of your vault. The full-size original of a photo taken this way also stays in the app's storage until you remove the app.

## Share to Nixe

In another app tap **Share** and choose **Nixe**.

| You share | It becomes |
|---|---|
| A web address | A [link note](./web-links) |
| Other text | A note in the inbox |
| Images | Files in the inbox (up to 100 at once, 50 MB each) |

What you share is saved when a vault is open. Without one it waits.

## What Android cannot do

| On the desktop | On Android |
|---|---|
| [Terminal](./terminal), [agent scripts](./agent-scripts) and [skills](./skills/) | Not there. Run them on the computer; the results arrive with the sync |
| [Graph and mind maps](./graph), splits, views of plugins, related notes | Not there |
| **Open folder**, more folders in one workspace | Not there. Clone a vault instead |
| PDF tab, status bar, tab bar | Not there. The tab overview lists the open tabs |
| Manage vault profiles | They can only be listed |
| Move files by dragging | Needs a mouse or trackpad. With a finger, long press and choose **Move to…** |
| Saved pages with a screenshot, PDF and HTML copy | The text of the page only |
| The `nixe` command line | Not there |
| Check for updates | **Settings** → **About** → **Check for updates**, then install the newer APK |
| A log file for bug reports | **Settings** → **About** → **Show log** or **Copy log** (the last 500 lines) |
| Your own certificate authorities for Git over HTTPS | Only the system certificates of Android |
