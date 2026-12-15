#!/usr/bin/env bash
# Download the client file of 20w14infinite from Mojang and take out the
# block states, the models, and the textures of blocks and items. The resource pack is
# made from these files. A license of Minecraft: Java Edition is necessary
# to use the client file. The files stay on the runner.
# Usage: bash probe/get-assets.sh <output directory>
set -euo pipefail

OUT=$1
mkdir -p "$OUT"
cd "$OUT"
META=https://piston-meta.mojang.com/v1/packages/c72805a04a8e08cd5d773230293dc88ccf2e5f4e/20w14infinite.json
curl -fsSL "$META" -o version.json
URL=$(node -p "require('./version.json').downloads.client.url")
SHA=$(node -p "require('./version.json').downloads.client.sha1")
curl -fsSL "$URL" -o client.jar
echo "$SHA  client.jar" | sha1sum -c -
unzip -q -o client.jar 'assets/minecraft/blockstates/*' 'assets/minecraft/models/*' 'assets/minecraft/textures/block/*' 'assets/minecraft/textures/item/*'
rm client.jar
echo "assets: $(find assets -type f | wc -l) files"
