# ADR 0022: The Git token on Android

- Status: Accepted (owner, 2026-12-19)
- Date: 2026-12-15
- Issues: #1488 (PBI of Feature #1481)
- Builds on: [ADR 0004](0004-tauri-on-ios-go-git2-for-git-sync-native-swift-only-for-file-access-outside-the-sandbox.md)

## Context

Git sync authenticates over HTTPS with a personal access token, one per remote host (ADR 0004).
The Rust core reaches the token through the trait `TokenStore` in
[`src-tauri/src/credentials.rs`](../../src-tauri/src/credentials.rs): `keyring` v3 on macOS,
Windows and Linux, `security-framework` in the access group of the app group on iOS. The token
never goes to the vault, a settings file or a log. The webview may ask whether a token is stored
and may store, replace and delete it, but it can never read it.

`keyring` v3 has no Android backend, so Android needs a store of its own. Android offers secure
keys, not a secret store: the Android Keystore holds a key that the app can use but not export,
and it is reachable through the Java API only. The choice is security-relevant and adds native
code to the app, as file access outside the sandbox would on iOS (ADR 0004, decision 4).

## Decision

1. **Nixe stores the Git token on Android with its own Kotlin code** in `src-tauri/gen/android`,
   without a third-party plugin.
2. **A non-exportable AES-GCM key in the Android Keystore encrypts the tokens.** Only the
   ciphertext, with what AES-GCM needs to decrypt it (the nonce and the tag), is written, to the
   app's private storage. The entries stay one per remote host.
3. **There is no fallback without the Keystore.** If the key cannot be created or used, or an
   entry cannot be decrypted, the operation fails; Nixe never writes the token in plain text or
   under a key kept in a file.
4. **The contract of `TokenStore` and of the commands stays as it is.** The Android store is the
   platform store behind the same trait. No command and no plugin call that the webview can
   invoke returns a token or a decrypted value; only the Rust core reads it.

## Consequences

- Easier: Git sync, the token commands and the frontend stay the same on all platforms. No new
  external dependency has to be trusted with the token or kept up to date.
- Harder: the app gets Kotlin code in `gen/android` and a bridge from Rust to it. Both need
  review as security code and have to survive a regeneration of the Android project by Tauri.
- Harder: the unit tests of the Rust core do not exercise the Keystore; the store has to be
  verified on an emulator or a device.
- The token is lost on uninstall: Android deletes the app's private storage and its Keystore
  keys. After a reinstall the user enters the token again.
- There is no backup of the key. Ciphertext that a backup or a device transfer restores cannot be
  decrypted, so the implementation keeps the token file out of Android's backups and treats an
  undecryptable entry as an error the user resolves by entering the token again. The same holds
  if Android invalidates the key.
- The Keystore stops the key from being copied off the device. It does not protect the token from
  code that runs as Nixe, which can ask the Keystore to decrypt; the rule that the webview never
  reads the token stays necessary.

## Alternatives

- **`keyring` v3, as on the desktop.** Not possible: it has no Android backend.
- **A third-party Tauri plugin for secure storage.** Not chosen: it would put foreign native code
  on the path of the token, and a general storage plugin typically exposes reading to the
  webview, which the contract forbids. The code Nixe needs is small.
- **Jetpack Security (`EncryptedSharedPreferences`).** Not chosen: Google deprecated the library,
  and it is a wrapper around the same Keystore key that Nixe can use directly.
- **A file in the app's private storage without the Keystore** (plain, or encrypted with a key in
  the app or next to the file). Not chosen: whoever can read the storage, through root, a backup
  or a forensic image, gets the token.
- **No stored token, ask for it on every sync.** Not chosen: typing a personal access token on a
  phone for each sync is not usable.
