# ADR 0014: Web pages open in the system browser, no web tab

- Status: Accepted (owner, 2026-12-01)
- Date: 2026-12-01
- Issues: #561, #567, #461, #751

## Context

Feature #461 wanted web links to open as a tab inside Nixe: a Tauri 2 child webview (`Window::add_child`)
over the tab area, with an address bar, back, forward, reload and "open in system browser". The spike
#567 (branch `feat/567-web-view-spike`, never merged) tried it on Linux (WebKitGTK) and found:

- **The page can read local files.** Tauri 2.12 registers the `asset:` protocol on every webview, also on
  the child with the remote page, and checks only the path scope (`assetProtocol.scope: ["**"]`), not the
  webview or the origin. A script on `https://example.com` fetched a file by its absolute path through
  `asset://localhost/…`. By the code the same holds on macOS and Windows.
- The native view covers the DOM overlays of Nixe (command palette, and by construction menus, tooltips
  and dialogs), does not follow a window resize by itself and needs a `gtk::Overlay` to sit over the tab
  area on Linux.
- One open page costs about 225 MB more memory (WebKit web and network process).
- macOS, Windows and Wayland were not tried.

The fix for the first point is an own `asset` protocol handler that serves only the app's webviews: about
300 lines of Tauri code to own and to follow across Tauri updates, with every image of the app going
through it. The material a vault reads from the web is already covered: Links keeps a saved page as a
note with its archived copy ([ADR 0010](0010-links-a-bookmark-library-in-the-vault.md)).

## Decision

Nixe does not show web pages in a tab. A web link opens in the system browser, as today (`openUrl` of
`@tauri-apps/plugin-opener`; only `http` and `https`). No child webview with a remote page is added to
the app. This ADR is the go or no-go of #561; Feature #461 and its PBIs #562–#565 and #567 are closed as not
planned, and the spike branch is not merged.

## Consequences

- No remote content runs next to the app's webview, so the `asset:` protocol and the IPC surface keep
  their current exposure; no own protocol handler to maintain.
- The Objective #751 is complete with the PDF tab (#752) and the highlights (#753); its acceptance
  criteria for web tabs fall away as its no-go clause says. Reading a web page in Nixe means its archived
  copy in Links.
- Switching between Nixe and the browser stays for pages that are not saved as links.
- A later wish for web tabs starts from this ADR: it needs the protocol fix and runs on all three
  desktop platforms before any UI work.

## Alternatives

- **Own `asset` protocol handler, then web tabs** (the spike's recommendation): closes the file leak, but
  costs the handler, the overlay, resize and memory work above and tests on macOS and Windows, for a
  feature the system browser already covers.
- **Merge the spike for debug builds only and decide later**: keeps code without a user and only
  postpones the decision.
