# App Store product page

The texts of the product page of **Nixe Notes** (`dev.nixe.app`) in App Store Connect, in English (U.S.), one file per field, ready to paste. `test/app-store/texts.test.ts` checks the limits of each field; `site/tests/support-privacy.test.ts` checks the pages the URLs lead to.

The owner pastes and uploads them; nothing here talks to App Store Connect.

## Which file goes where

On the version page (**Distribution → iOS App → <version>**):

| Field in App Store Connect | File | Limit |
|---|---|---|
| Promotional Text | `en-US/promotional_text.txt` | 170 characters |
| Description | `en-US/description.txt` | 4000 characters, no HTML |
| Keywords | `en-US/keywords.txt` | 100 bytes, comma-separated |
| Support URL | `en-US/support_url.txt` | |
| Marketing URL | `en-US/marketing_url.txt` | |
| Copyright | `en-US/copyright.txt` | |
| App Review Information → Notes | `en-US/review_notes.txt` | 4000 bytes |

On **App Information**:

| Field in App Store Connect | File |
|---|---|
| Privacy Policy URL | `en-US/privacy_policy_url.txt` |

`en-US/claim.txt` is no field: it is the short claim on the header image (#1742).

## Pictures

`pnpm screenshots:store` writes the screenshots (`en-US/screenshots/<device>/`, #1741) and the header image `en-US/header.png` (#1742). The header image is the universal asset (5244×2950), which App Store Connect uses for the header of the product page and for the search results; upload it there.

## The version

The version page is named after the version of the build it ships, and the build gets it from GitVersion in the TestFlight workflow (`docs/ios.md`). So there is no file for it: create the version page with the version of the TestFlight build you submit.

## The demo vault for the review

The review notes send the reviewer to the public repository [GravionLabs/nixe-demo-vault](https://github.com/GravionLabs/nixe-demo-vault): it clones without an account. Its notes are those of the demo backend (`src/demo/nixe/data.ts`). When those change much, copy them over, so the reviewer sees what the screenshots show.

## Not here

The answers on app privacy, the age rating, the price and the category, which the owner gives in App Store Connect.
