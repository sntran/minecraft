#!/usr/bin/env bash
# Compile the ViaProxy plugin.
# Usage: bash layer/build-plugin.sh <ViaProxy.jar> <output jar>
set -euo pipefail
HERE=$(cd "$(dirname "$0")" && pwd)
VIA=$1
OUT=$2
TMP=$(mktemp -d)
javac -nowarn -cp "$VIA" -d "$TMP" "$HERE/plugin/src/infinite/InfinitePlugin.java"
cp "$HERE/plugin/src/viaproxy.yml" "$TMP/"
( cd "$TMP" && jar cf "$OUT" . )
rm -rf "$TMP"
echo "plugin: $OUT"
