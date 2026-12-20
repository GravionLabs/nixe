# ADR 0021: A mobile shell of its own for the iPhone and the iPad

- Status: Accepted (owner, 2026-12-19)
- Date: 2026-12-12
- Issues: #1400 (PBI of Feature #1395)

## Context

The iPhone and the iPad run the same app as the desktop, but the desktop shell does not fit them.
Today the shell is chosen in two ways (see the deviations in [STYLEGUIDE.md](../STYLEGUIDE.md#deviations)):

- `app.component` picks the mobile bar by platform on iOS (`detectPlatform`) and by window width
  below 600 px (`isMobileLayout`).
- On a phone, Nixe keeps `hx-app-shell` and puts its own `app-mobile-bar` below it, not the Helix
  `hx-mobile-shell` and `hx-bottom-bar` (#122).

The width rule was made for the web and demo build, which run in a phone browser where the platform
is not known. It is not the right rule for the apps: a window of the desktop app is never narrower
than 600 px, so on the desktop only the platform decides, and on a phone the layout should follow the
device, not the width of a window. Feature #1395 asked for a decision on the mobile shell as a whole.
It is recorded here so that the deviations of the style guide can point to one place.

## Decision

- **The shell is chosen by platform.** On iOS the app uses the mobile shell, on the desktop the
  desktop shell. The width rule stays only for the web and the demo build.
- **Menu variant B.** The menu of the mobile shell is variant B of Feature #1395.
- **One note on the phone.** The phone shows one note at a time.
- **The iPad uses the mobile shell.** The iPad runs the mobile shell for now. A wide iPad layout
  (using the width of the iPad) is a later decision of its own.
- **Helix first, in parallel.** The Helix shell components come first; the Nixe work on the shell
  runs in parallel with them.
- **Rejected: variant A (tab bar).**
- **Rejected: variant C (navigation stack).**

The two deviations of [STYLEGUIDE.md](../STYLEGUIDE.md#deviations) (the shell by width, and the
phone's bottom bar) point to this ADR.

## Consequences

- The platform decides the shell on iOS and the desktop. A narrow desktop window keeps the desktop
  shell. The style guide and the code describe the same rule.
- The iPad gets the phone layout until a wide iPad layout is decided. Its screens may look narrow on
  a large display; that is accepted for now.
- Helix work is needed before the mobile shell can use Helix components for every part. Until it
  lands, the Nixe bar stays a deviation with a reason.
- Variants A and C are closed. Choosing one of them later needs a new ADR.

## Alternatives

- **Variant A, a tab bar.** Rejected in Feature #1395. Its reasons are recorded there.
- **Variant C, a navigation stack.** Rejected in Feature #1395. Its reasons are recorded there.
- **Keep the width rule for the apps.** Rejected: a window width says nothing about the device, and
  the desktop window never reaches a phone width.
