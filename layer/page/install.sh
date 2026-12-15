#!/usr/bin/env bash
# Prepare the browser client (minecraft-web-client 3.0.0) for private play.
# Usage: bash layer/page/install.sh <directory of the client>
#
# 1. The page script for the sky (infinite.js). The page loads it before
#    the scripts of the client.
# 2. The settings (config.json). The web server of the client merges the
#    file public/config.json into its configuration. The file turns off
#    the skins (they send the player name to playerdb.co), the
#    performance reports, the error reports, and the music. The settings
#    menu can not turn them on again. The file also removes the lists of
#    public servers and public proxies, and the links to the GitHub and
#    Discord pages in the pause menu.
# 3. The page has a script of a visitor statistics service
#    (cloud.umami.is). This step removes it.
set -euo pipefail

HERE=$(cd "$(dirname "$0")" && pwd)
WEB=$1
PAGE=$WEB/dist/index.html
[ -f "$PAGE" ] || { echo "The file $PAGE does not exist." >&2; exit 1; }
mkdir -p "$WEB/public"

cp "$HERE/infinite.js" "$WEB/public/infinite.js"
cp "$HERE/config.json" "$WEB/public/config.json"

grep -q '/infinite.js' "$PAGE" ||
  sed -i '0,/<head>/s||<head>\n    <script src="/infinite.js"></script>|' "$PAGE"
sed -i '/cloud\.umami\.is/d' "$PAGE"

grep -q '/infinite.js' "$PAGE" || { echo "The page script was not added to $PAGE." >&2; exit 1; }
if grep -q 'umami' "$PAGE"; then
  echo "The statistics script is still in $PAGE." >&2
  exit 1
fi
echo "page: ready"
