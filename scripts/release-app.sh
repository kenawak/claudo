#!/usr/bin/env bash
#
# Build the claudo desktop app, signed as well as this Mac can manage.
#
#   nothing in the keychain   ad-hoc signature. Runs here, nowhere else.
#   a Developer ID            real signature. Runs anywhere, after one warning.
#   Developer ID + notary     signed and notarised. Runs anywhere, silently.
#
# No secret lives in this file, or in any file. The certificate sits in your
# login keychain; the notary password sits in a keychain profile that only
# notarytool can read. README.md -> "Signing the app" has the two commands
# that put them there.
#
#   scripts/release-app.sh              build
#   scripts/release-app.sh --install    build, then replace /Applications/claudo.app
#
set -euo pipefail

cd "$(dirname "$0")/.."
NOTARY_PROFILE=${CLAUDO_NOTARY_PROFILE:-claudo-notary}
INSTALL=no
[ "${1:-}" = "--install" ] && INSTALL=yes

say() { printf '\n\033[1m%s\033[0m\n' "$*"; }

# ---------------------------------------------------------------- the identity

identity=$(
  security find-identity -v -p codesigning 2>/dev/null |
    sed -n 's/.*"\(Developer ID Application: [^"]*\)".*/\1/p' | head -1
)

if [ -n "$identity" ]; then
  say "signing as $identity"
  config="{\"bundle\":{\"macOS\":{\"signingIdentity\":\"$identity\"}}}"
else
  say "signing ad-hoc"
  echo "No Developer ID in the keychain, so this build only runs on this Mac."
  echo "README.md -> \"Signing the app\" has the three steps to change that."
  config='{"bundle":{"macOS":{"signingIdentity":"-"}}}'
fi

# ------------------------------------------------------------------ the daemon

# The page is bundled through bun-plugin-tailwind, so this step — and only
# this step — needs node_modules.
[ -d node_modules ] || { say "installing build dependencies"; bun install; }

say "compiling the board into one binary"
bun run scripts/daemon.ts

# ----------------------------------------------------------------- the bundles

say "building"
npx --yes @tauri-apps/cli@2 build --config "$config"

app=app/src-tauri/target/release/bundle/macos/claudo.app

say "checking the signature"
codesign --verify --deep --strict --verbose=2 "$app"
codesign -dv "$app" 2>&1 | grep -E 'Signature|TeamIdentifier|flags'

# The daemon is signed as nested code inside the bundle, and it is Bun, so it
# needs the JIT entitlements too. Tauri signs sidecars with the app's identity
# but not the app's entitlements, so that is done here — and re-signing nested
# code breaks the outer seal, which is why the bundle is signed again after.
say "entitling the daemon"
entitle() { # <binary or bundle>
  # A timestamp needs a real certificate behind it; ad-hoc cannot have one.
  set -- --force --options runtime --entitlements app/src-tauri/claudo.entitlements "$@"
  if [ -n "$identity" ]; then
    codesign "$@" --timestamp --sign "$identity"
  else
    codesign "$@" --sign -
  fi
}
entitle "$app/Contents/MacOS/claudod"   # nested code, signed last-to-first
entitle "$app"                          # re-seals the bundle around it
codesign --verify --deep --strict "$app"
codesign -d --entitlements - "$app/Contents/MacOS/claudod" 2>&1 | grep -q allow-jit &&
  echo "the daemon is allowed to JIT"

# ------------------------------------------------------------- the disk image

# Tauri's own dmg step drives Finder with AppleScript to lay the window out,
# and where Finder or Spotlight keeps hold of the mounted volume it can never
# unmount it again ("hdiutil: couldn't unmount - Resource busy"). hdiutil on
# its own is enough: the app, and a link to drop it into, is the whole layout.
say "building the disk image"
version=$(/usr/libexec/PlistBuddy -c 'Print :CFBundleShortVersionString' "$app/Contents/Info.plist")
dmg=app/src-tauri/target/release/bundle/dmg/claudo_${version}_aarch64.dmg
stage=$(mktemp -d)
ditto "$app" "$stage/claudo.app"
ln -s /Applications "$stage/Applications"
mkdir -p "$(dirname "$dmg")"
rm -f "$dmg"
hdiutil create -volname claudo -srcfolder "$stage" -ov -format UDZO -quiet "$dmg"
rm -rf "$stage"
echo "$(du -h "$dmg" | cut -f1) — $dmg"

# --------------------------------------------------------------- notarisation

notarise() { # <file to submit> <thing to staple>
  echo "submitting $(basename "$1") — Apple usually takes a few minutes"
  xcrun notarytool submit "$1" --keychain-profile "$NOTARY_PROFILE" --wait
  xcrun stapler staple "$2"
}

if [ -z "$identity" ]; then
  say "not notarising — an ad-hoc build cannot be notarised"
elif ! xcrun notarytool history --keychain-profile "$NOTARY_PROFILE" >/dev/null 2>&1; then
  say "not notarising — no keychain profile called $NOTARY_PROFILE"
  echo "The app is properly signed; macOS will still warn on a machine that has"
  echo "never seen it. README.md -> \"Signing the app\", step 2 fixes that."
else
  say "notarising"
  zip=$(mktemp -d)/claudo.zip
  ditto -c -k --keepParent "$app" "$zip"
  notarise "$zip" "$app"
  notarise "$dmg" "$dmg"
  rm -rf "$(dirname "$zip")"
  say "gatekeeper's verdict"
  spctl -a -vvv "$app"
fi

# -------------------------------------------------------------- /Applications

if [ "$INSTALL" = yes ]; then
  say "installing"
  installed=/Applications/claudo.app
  if [ -d "$installed" ]; then
    # Only ever touch a bundle that is ours, and only after it has quit:
    # the boot registration points at this path and must not be left dangling.
    [ "$(/usr/libexec/PlistBuddy -c 'Print :CFBundleIdentifier' \
        "$installed/Contents/Info.plist" 2>/dev/null)" = dev.kenawak.claudo ] ||
      { echo "$installed is not claudo — refusing to replace it"; exit 1; }
    osascript -e 'tell application "claudo" to quit' 2>/dev/null || true
    sleep 1
    rm -rf "$installed"
  fi
  ditto "$app" "$installed"
  echo "$installed"
  open "$installed"
fi

say "done"
echo "$app"
echo "$dmg"
