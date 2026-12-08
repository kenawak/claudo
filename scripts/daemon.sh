#!/usr/bin/env bash
#
# The board, compiled into one file: the bun runtime, React, the bundled page
# and the transcript scanner, all inside it. This is what makes a downloaded
# app self-contained — without it the app is a window looking for a checkout
# and a bun to run it with.
#
# The page is bundled through bun-plugin-tailwind (bunfig.toml), so this step —
# and only this step — needs node_modules. Named for the Rust host triple,
# because that is the name Tauri's `externalBin` looks for.
#
#   scripts/daemon.sh        → app/src-tauri/binaries/claudod-<triple>
#
set -euo pipefail

cd "$(dirname "$0")/.."

triple=$(rustc -vV | sed -n 's/^host: //p')
case "$triple" in
  aarch64-apple-darwin) target=bun-darwin-arm64 ;;
  x86_64-apple-darwin) target=bun-darwin-x64 ;;
  *) echo "don't know which bun target goes with $triple" >&2; exit 1 ;;
esac

[ -d node_modules ] || bun install

out=app/src-tauri/binaries/claudod-$triple
mkdir -p "$(dirname "$out")"
# A standalone binary is the bun runtime with the bundle appended, and writing
# one over a longer file has been seen to leave the old tail in place — which
# costs tens of megabytes in the app for nothing. Start from no file.
rm -f "$out"
bun build --compile --minify --sourcemap=none --target="$target" \
  server/server.ts --outfile "$out"
echo "$(du -h "$out" | cut -f1) — $out"
