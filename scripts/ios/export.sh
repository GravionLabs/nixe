#!/usr/bin/env bash
# Signs an unsigned archive, exports the IPA for App Store Connect and checks it (docs/ios.md).
# Uploads nothing.
# Usage: export.sh <xcarchive> <out>
# Environment: IOS_ASC_KEY_ID, IOS_ASC_ISSUER_ID, IOS_ASC_KEY_CONTENT (text of the .p8), APPLE_TEAM_ID
# Runs with the bash 3.2 of macOS.
set -euo pipefail

group=group.dev.nixe.app

fail() {
  echo "export.sh: $*" >&2
  exit 1
}

missing=()
for name in IOS_ASC_KEY_ID IOS_ASC_ISSUER_ID IOS_ASC_KEY_CONTENT APPLE_TEAM_ID; do
  [ -n "${!name:-}" ] || missing+=("$name")
done
[ "${#missing[@]}" -eq 0 ] || fail "not set: ${missing[*]}"

[ "$#" -eq 2 ] || fail "usage: export.sh <xcarchive> <out>"
[ -d "$1" ] || fail "the archive is not a directory"
archive="$(cd -- "$1" && pwd -P)"
here="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)"
apple="$here/../../src-tauri/gen/apple"

app="$archive/Products/Applications/Nixe.app"
extension="$app/PlugIns/ShareExtension.appex"
[ -d "$app" ] || fail "the archive has no Nixe.app"
[ -d "$extension" ] || fail "the archive has no ShareExtension.appex"

mkdir -p -- "$2"
out="$(cd -- "$2" && pwd -P)"
for old in "$out"/*.ipa; do
  [ ! -e "$old" ] || fail "the output folder already holds an IPA"
done

umask 077
work="$(mktemp -d "${TMPDIR:-/tmp}/nixe-ios-export.XXXXXX")"
trap 'rm -rf -- "$work"' EXIT

key="$work/AuthKey.p8"
printf '%s\n' "$IOS_ASC_KEY_CONTENT" > "$key"
# No child process gets the key through its environment.
unset IOS_ASC_KEY_CONTENT

# What the output never shows. macOS tools may print /private/var as /var.
secrets=("$archive" "${archive#/private}" "$key" "${key#/private}" \
  "$IOS_ASC_KEY_ID" "$IOS_ASC_ISSUER_ID" "$APPLE_TEAM_ID")
while IFS= read -r line; do
  case "$line" in '' | -----*) ;; *) secrets+=("$line") ;; esac
done < "$key"

redact() {
  local line secret
  while IFS= read -r line || [ -n "$line" ]; do
    for secret in "${secrets[@]}"; do
      line="${line//"$secret"/***}"
    done
    printf '%s\n' "$line"
  done
}

# run <step> <command...>: xcodebuild and codesign print paths and key arguments, so their output is
# shown only after a failure and redacted.
run() {
  local step="$1"
  shift
  echo "$step"
  if ! "$@" > "$work/log" 2>&1; then
    redact < "$work/log" >&2
    fail "failed: $step"
  fi
}

# The export reads the entitlements from the signatures in the archive, so each bundle gets an ad-hoc
# one. The extension first: the signature of the app covers it.
run "Sign the share extension ad hoc" codesign --force --sign - \
  --entitlements "$apple/ShareExtension/ShareExtension.entitlements" "$extension"
run "Sign the app ad hoc" codesign --force --sign - \
  --entitlements "$apple/nixe_iOS/nixe_iOS.entitlements" "$app"

run "Write the export options" node "$here/export-options.mjs" "$APPLE_TEAM_ID" "$work/ExportOptions.plist"
run "Export the IPA" xcodebuild -exportArchive \
  -archivePath "$archive" \
  -exportPath "$out" \
  -exportOptionsPlist "$work/ExportOptions.plist" \
  -allowProvisioningUpdates \
  -authenticationKeyPath "$key" \
  -authenticationKeyID "$IOS_ASC_KEY_ID" \
  -authenticationKeyIssuerID "$IOS_ASC_ISSUER_ID"

ipas=("$out"/*.ipa)
[ "${#ipas[@]}" -eq 1 ] && [ -f "${ipas[0]}" ] || fail "the export did not write exactly one IPA"
run "Unpack the IPA" unzip -q "${ipas[0]}" -d "$work/ipa"

# check <name> <bundle>: the bundle is signed for distribution and the app group is in the signature;
# sets `version` and `build` of the bundle.
check() {
  local name="$1" bundle="$2"
  [ -d "$bundle" ] || fail "the IPA has no $name"
  # App Store Connect takes only an Apple Distribution certificate (error 90035); the cloud-managed
  # one Xcode uses is named "Apple Distribution" too. The other lines name paths, so a failure shows
  # only who signed, redacted.
  codesign -dvv "$bundle" > "$work/signature" 2>&1 || true
  if ! grep -q '^Authority=Apple Distribution' "$work/signature"; then
    grep -E '^(Authority|TeamIdentifier|Signature)=' "$work/signature" | redact >&2 || true
    fail "$name in the IPA is not signed for distribution"
  fi
  # App Store Connect reports a signature that fails its own requirement as 90035 too. One known cause:
  # a letter with an accent in the name of the certificate (#1366); the name itself is not shown.
  if ! codesign --verify --deep --strict --verbose=2 "$bundle" > "$work/verify" 2>&1; then
    redact < "$work/verify" >&2
    if grep '^Authority=Apple Distribution' "$work/signature" | LC_ALL=C grep -q '[^ -~]'; then
      echo "The name of the certificate has a character outside ASCII" >&2
    fi
    fail "$name in the IPA does not pass the check of its signature"
  fi
  codesign -d --entitlements - --xml "$bundle" > "$work/entitlements.plist" 2> /dev/null ||
    fail "$name in the IPA: the entitlements are not readable"
  plutil -extract 'com\.apple\.security\.application-groups' xml1 -o "$work/groups.plist" \
    "$work/entitlements.plist" > /dev/null 2>&1 || fail "$name in the IPA has no app group"
  grep -qF "<string>$group</string>" "$work/groups.plist" ||
    fail "$name in the IPA does not have the app group $group"
  version="$(plutil -extract CFBundleShortVersionString raw -o - "$bundle/Info.plist" 2> /dev/null)" ||
    fail "$name in the IPA has no CFBundleShortVersionString"
  build="$(plutil -extract CFBundleVersion raw -o - "$bundle/Info.plist" 2> /dev/null)" ||
    fail "$name in the IPA has no CFBundleVersion"
}

echo "Check the IPA"
ipa_app="$work/ipa/Payload/Nixe.app"
check Nixe.app "$ipa_app"
app_version="$version ($build)"
check ShareExtension.appex "$ipa_app/PlugIns/ShareExtension.appex"
[ "$version ($build)" = "$app_version" ] ||
  fail "the versions differ: app $app_version, extension $version ($build)"
echo "Exported Nixe $app_version"
