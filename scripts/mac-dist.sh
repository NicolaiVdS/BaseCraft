#!/bin/bash
# macOS installers in the CI. Where the repository has the signing secrets, the application is signed with the Developer ID
# certificate (hardened runtime and electron-builder's default entitlements) and notarized by Apple, then checked; elsewhere
# (a fork, a pull request, a repository without the secrets) the installers are unsigned, as before.
#   CSC_LINK                  the Developer ID Application certificate with its key (.p12), in base64
#   CSC_KEY_PASSWORD          the .p12's password
#   APPLE_ID, APPLE_APP_SPECIFIC_PASSWORD, APPLE_TEAM_ID   the account that notarizes (no APPLE_ID: signed, not notarized)
# Usage: mac-dist.sh <output folder> [electron-builder arguments]
set -eo pipefail   # no -u: "$@" without arguments is an error under it in macOS's bash 3.2
out=$1; shift
build() { npx electron-builder "$@" --mac --arm64 --publish never; }

# An empty CSC_LINK is not « none » for electron-builder, which would try to import it; and it signs nothing in a pull
# request (GITHUB_BASE_REF), whatever it is given.
if [ -z "${CSC_LINK:-}" ] || [ -n "${GITHUB_BASE_REF:-}" ]; then
  unset CSC_LINK CSC_KEY_PASSWORD APPLE_ID APPLE_APP_SPECIFIC_PASSWORD APPLE_TEAM_ID
  build "$@"
  echo "macOS installers: unsigned"
  exit 0
fi

# The job turns the identity search off (CSC_IDENTITY_AUTO_DISCOVERY=false: nothing to find on Windows and Linux); with it
# off, electron-builder ignores the certificate it has just imported into its own keychain.
CSC_IDENTITY_AUTO_DISCOVERY=true build "$@"

# A build that skipped the signature or the notarization only warns: checked here, so that the job fails instead.
app=$(find "$out/mac-arm64" -maxdepth 1 -name '*.app')
codesign --verify --deep --strict --verbose=2 "$app"
signature=$(codesign --display --verbose=2 "$app" 2>&1)
grep -q 'Authority=Developer ID Application' <<< "$signature"   # not an ad-hoc signature
dmg=$(find "$out" -maxdepth 1 -name '*.dmg')
codesign --verify --strict --verbose=2 "$dmg"   # signed by electron-builder (dmg.sign in package.json)
if [ -n "${APPLE_ID:-}" ]; then
  xcrun stapler validate "$app"   # the notarization ticket, stapled by electron-builder
  # electron-builder notarizes the application only: the signed disk image is sent too, so that Gatekeeper accepts it as
  # well when it is opened, then given its ticket (its blockmap is left stale: no auto-update reads it).
  xcrun notarytool submit "$dmg" --apple-id "$APPLE_ID" --password "$APPLE_APP_SPECIFIC_PASSWORD" --team-id "$APPLE_TEAM_ID" --wait
  xcrun stapler staple "$dmg"
  spctl --assess --type open --context context:primary-signature --verbose=2 "$dmg"
  echo "macOS installers: signed and notarized"
else
  echo "macOS installers: signed, not notarized (no APPLE_ID)"
fi
