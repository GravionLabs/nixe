# Privacy

Nixe collects no data. GravionLabs runs no server for Nixe, has no account system and receives nothing from the app: no tracking, no analytics, no crash reports, no ads.

Your notes stay on your device and in the Git repository you choose.

## What the app sends, and where

Nixe connects to a server only for something you asked for:

| When | Where | What |
|---|---|---|
| You clone, sync or push a vault | The Git host of its repository, for example GitHub | The notes of the vault, with your token when the repository is private |
| You add or update a profile repository | The Git host of that repository | A request for its files; nothing of your vault |
| You sign in with GitHub | github.com | The sign-in; GitHub gives Nixe a token for your repositories |
| You save a web page, from the share sheet or the app | The server of that page | A request for the page, to keep its title, description and text |
| A note shows an image from the web | The server of that image | A request for the image |

What these servers do with a request is up to their own privacy policies, for example [GitHub's](https://docs.github.com/site-policy/privacy-policies/github-general-privacy-statement).

The desktop app also checks for updates on GitHub when you ask it to. The iPhone app does not; TestFlight and the App Store offer new versions. The Android app does not either; you install the APK of a newer release yourself.

## What stays on your device

- Your token, in the keychain of the iPhone (on the desktop, in the keychain of the system), never in the vault.
- On Android, the token is encrypted with a key of the Android Keystore and kept out of backups and device transfers.
- The settings of the app and the list of your vaults.

Delete the app, and they are gone. Your vault stays in the Git repository.

On Android, the system's own backup, if it is turned on for your phone, can copy files of the app, your vaults and settings among them, to your Google account and restore them when you install Nixe again. The token is not part of it.

## Permissions on Android

The Android app asks for one permission of the system, access to the network. It has no permission for the camera, your photos or your files: **Photo to inbox** uses the camera app or the picker of the system.

## Questions

Ask in the [issues on GitHub](https://github.com/GravionLabs/nixe/issues) or see [Support](./support).
