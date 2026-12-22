#!/usr/bin/env bash
# Builds Spoolink-Setup-<version>.exe with NSIS (apt install nsis).
# Usage: bridge/windows/installer/build.sh [output-dir]
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
BRIDGE="$(cd "$HERE/../.." && pwd)"
OUT="${1:-$BRIDGE/../dist}"
VERSION="$(node -p "require('$BRIDGE/package.json').version")"
NODE_VERSION=22.24.0
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
STAGE="$WORK/stage"
mkdir -p "$STAGE/bridge" "$STAGE/node" "$OUT"

# Node.js for Windows (x64; Windows on Arm runs it too), checked against
# the official checksums.
CACHE="${NODE_CACHE:-$HOME/.cache/spoolink}"
mkdir -p "$CACHE"
ZIP="$CACHE/node-v$NODE_VERSION-win-x64.zip"
if [ ! -f "$ZIP" ]; then
  curl -sSfL -o "$ZIP" "https://nodejs.org/dist/v$NODE_VERSION/node-v$NODE_VERSION-win-x64.zip"
fi
curl -sSfL "https://nodejs.org/dist/v$NODE_VERSION/SHASUMS256.txt" | grep " node-v$NODE_VERSION-win-x64.zip\$" | awk '{print $1"  '"$ZIP"'"}' | sha256sum -c - >/dev/null
unzip -q -j "$ZIP" "node-v$NODE_VERSION-win-x64/node.exe" -d "$STAGE/node"

# Spoolink itself, with its (plain JavaScript) dependencies ready to run.
cp -r "$BRIDGE/src" "$BRIDGE/public" "$BRIDGE/app-web" "$BRIDGE/tools" "$BRIDGE/package.json" "$BRIDGE/package-lock.json" "$STAGE/bridge/"
(cd "$STAGE/bridge" && ONNXRUNTIME_NODE_INSTALL=skip npm ci --omit=dev --omit=optional --no-audit --no-fund --loglevel=error)
rm -f "$STAGE/bridge/package-lock.json"
for f in start-bridge.vbs open-spoolink.vbs; do sed 's/\r$//; s/$/\r/' "$BRIDGE/windows/$f" > "$STAGE/$f"; done

EXE="Spoolink-Setup-$VERSION.exe"
(cd "$HERE" && makensis -V2 -DVERSION="$VERSION" -DSTAGE="$STAGE" -DOUTFILE="$OUT/$EXE" spoolink.nsi)
echo "$OUT/$EXE"
