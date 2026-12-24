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
# The text "-" reads the dimensions from the standard input, one in each
# line. Then one program makes the files for many dimensions
# (layer/web-hook.js uses this).
set -euo pipefail

ROOT=$(cd "$(dirname "$0")/.." && pwd)
RUN=$ROOT/run
OUT=$1
shift
mkdir -p "$OUT" "$RUN/game" "$RUN/dimdump/libs" "$RUN/dimdump/classes"
OUT=$(cd "$OUT" && pwd)
[ -f "$RUN/server/server.jar" ] || { echo "The file $RUN/server/server.jar does not exist." >&2; exit 1; }

cd "$RUN/game"
META=https://piston-meta.mojang.com/v1/packages/c72805a04a8e08cd5d773230293dc88ccf2e5f4e/20w14infinite.json
# Get one file of the game, if it does not exist: get <name> <key in version.json>
get() {
  [ ! -f "$1" ] || return 0
  [ -s version.json ] || curl -fsSL "$META" -o version.json
  curl -fsSL "$(node -p "require('./version.json').downloads.$2.url")" -o "$1.part"
  echo "$(node -p "require('./version.json').downloads.$2.sha1")  $1.part" | sha1sum -c -
  mv "$1.part" "$1"
}
get client.jar client
get client.txt client_mappings

# The client file does not contain its libraries. The server file does.
# The classes of the game in the server file must not be on the class path.
if [ ! -d "$RUN/dimdump/libs/com" ]; then
  unzip -q -o "$RUN/server/server.jar" 'com/*' 'it/*' 'io/*' 'org/*' 'javax/*' 'joptsimple/*' -d "$RUN/dimdump/libs"
fi
if [ ! "$RUN/dimdump/classes/infinite/DimDump.class" -nt "$ROOT/layer/dimdump/DimDump.java" ]; then
  javac --release 8 -Xlint:-options -d "$RUN/dimdump/classes" "$ROOT/layer/dimdump/DimDump.java"
fi
exec java -Djava.awt.headless=true ${DIMDUMP_JAVA_OPTS:-} -cp "$RUN/game/client.jar:$RUN/dimdump/libs:$RUN/dimdump/classes" infinite.DimDump \
  "$RUN/game/client.txt" "$OUT" "$@" 2> "$RUN/dimdump/errors.log"
