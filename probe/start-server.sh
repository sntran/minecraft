#!/usr/bin/env bash
# Download the official 20w14infinite server from Mojang and start it.
# The server files stay on the computer. They do not go into the repository.
# A server file that exists and has the correct SHA-1 is not downloaded again.
# Usage: bash probe/start-server.sh [download]
# With "download", the script only gets the server file.
#
# Settings: VIEW_DISTANCE (6), GAMEMODE (creative), DIFFICULTY (peaceful),
# PLAYER_IDLE_TIMEOUT (0: no limit; else the minutes before the server
# disconnects a player who does not move), MAX_PLAYERS (4), MOTD,
# SERVER_JAVA_OPTS ("-Xms1G -Xmx3G"), SERVER_START_SECONDS (240),
# RESOURCE_PACK_URL and RESOURCE_PACK_SHA1.
set -euo pipefail

ROOT=$(cd "$(dirname "$0")/.." && pwd)
RUN=$ROOT/run
mkdir -p "$RUN/server" "$RUN/logs"
cd "$RUN/server"

META=https://piston-meta.mojang.com/v1/packages/c72805a04a8e08cd5d773230293dc88ccf2e5f4e/20w14infinite.json
[ -s version.json ] || curl -fsSL "$META" -o version.json
URL=$(node -p "require('./version.json').downloads.server.url")
SHA=$(node -p "require('./version.json').downloads.server.sha1")
if ! echo "$SHA  server.jar" | sha1sum -c --status - 2>/dev/null; then
  curl -fsSL "$URL" -o server.jar.part
  mv server.jar.part server.jar
fi
echo "$SHA  server.jar" | sha1sum -c -
[ "${1:-}" != download ] || exit 0

# The server does not start until the Minecraft EULA is accepted.
echo "eula=true" > eula.txt

cat > server.properties <<PROPS
online-mode=false
gamemode=${GAMEMODE:-creative}
force-gamemode=true
difficulty=${DIFFICULTY:-peaceful}
spawn-protection=0
view-distance=${VIEW_DISTANCE:-6}
max-players=${MAX_PLAYERS:-4}
max-tick-time=-1
allow-flight=true
server-ip=127.0.0.1
server-port=25565
player-idle-timeout=${PLAYER_IDLE_TIMEOUT:-0}
motd=${MOTD:-20w14infinite test}
PROPS
# The server tells each client to load this resource pack.
if [ -n "${RESOURCE_PACK_URL:-}" ]; then
  echo "resource-pack=$RESOURCE_PACK_URL" >> server.properties
  echo "resource-pack-sha1=${RESOURCE_PACK_SHA1:-}" >> server.properties
fi

# Commands for the server console go into this pipe.
rm -f "$RUN/console.in"
mkfifo "$RUN/console.in"
nohup bash -c "tail -f '$RUN/console.in' | java ${SERVER_JAVA_OPTS:--Xms1G -Xmx3G} -jar server.jar nogui" \
  > "$RUN/logs/server.log" 2>&1 &
echo $! > "$RUN/server.pid"

# Wait until the server is ready.
for i in $(seq 1 $(( ${SERVER_START_SECONDS:-240} * 2 ))); do
  if grep -q 'Done (' "$RUN/logs/server.log"; then
    echo "The server is ready."
    exit 0
  fi
  sleep 0.5
done
echo "The server did not become ready." >&2
tail -n 40 "$RUN/logs/server.log" >&2
exit 1
