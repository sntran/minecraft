#!/usr/bin/env bash
# Write the values of one or more dimensions of 20w14infinite as JSON:
# the fog, the sky, the sun, the moon, the clouds, the light, the length of
# a day, and the colors of the biomes.
# The program layer/dimdump/DimDump.java uses the classes in the client
# file of the game. A license of Minecraft: Java Edition is necessary to
# use the client file. The files of Mojang stay in the directory run.
# The libraries come from the server file, thus run probe/start-server.sh
# or probe/local.sh first.
#
# Usage: bash layer/dimdump.sh <output directory> <dimension>...
# DIMDUMP_JAVA_OPTS: the Java options, for example "-Xmx256M" on a small
# computer.
# A dimension is a text as in the command /warp, or the number of the
# dimension in the network protocol. The text "special" is for all the
# dimensions that have their own class in the game.
set -euo pipefail

ROOT=$(cd "$(dirname "$0")/.." && pwd)
RUN=$ROOT/run
OUT=$1
shift
mkdir -p "$OUT" "$RUN/game" "$RUN/dimdump/libs" "$RUN/dimdump/classes"
OUT=$(cd "$OUT" && pwd)
[ -f "$RUN/server/server.jar" ] || { echo "The file $RUN/server/server.jar does not exist." >&2; exit 1; }

cd "$RUN/game"
if [ ! -f client.jar ] || [ ! -f client.txt ]; then
  META=https://piston-meta.mojang.com/v1/packages/c72805a04a8e08cd5d773230293dc88ccf2e5f4e/20w14infinite.json
  curl -fsSL "$META" -o version.json
  curl -fsSL "$(node -p "require('./version.json').downloads.client.url")" -o client.jar
  echo "$(node -p "require('./version.json').downloads.client.sha1")  client.jar" | sha1sum -c -
  curl -fsSL "$(node -p "require('./version.json').downloads.client_mappings.url")" -o client.txt
  echo "$(node -p "require('./version.json').downloads.client_mappings.sha1")  client.txt" | sha1sum -c -
fi

# The client file does not contain its libraries. The server file does.
# The classes of the game in the server file must not be on the class path.
if [ ! -d "$RUN/dimdump/libs/com" ]; then
  unzip -q -o "$RUN/server/server.jar" 'com/*' 'it/*' 'io/*' 'org/*' 'javax/*' 'joptsimple/*' -d "$RUN/dimdump/libs"
fi
if [ ! "$RUN/dimdump/classes/infinite/DimDump.class" -nt "$ROOT/layer/dimdump/DimDump.java" ]; then
  javac --release 8 -Xlint:-options -d "$RUN/dimdump/classes" "$ROOT/layer/dimdump/DimDump.java"
fi
java -Djava.awt.headless=true ${DIMDUMP_JAVA_OPTS:-} -cp "$RUN/game/client.jar:$RUN/dimdump/libs:$RUN/dimdump/classes" infinite.DimDump \
  "$RUN/game/client.txt" "$OUT" "$@" 2> "$RUN/dimdump/errors.log"
