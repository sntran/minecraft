#!/usr/bin/env bash
# Run the complete chain on one Linux computer, with no tunnel:
#   browser -> minecraft-web-client 3.0.0 and the page script of the layer
#   -> ViaProxy 3.4.14 and the plugin -> the official 20w14infinite server.
# The computer must connect to the hosts of Mojang and to github.com.
# It needs Java 17 or later, Node.js 22, zip, unzip, and curl.
# The files go into the directory run. They do not go into the repository.
#
# Usage: bash probe/local.sh [start|stop]
#   HOST=192.168.1.20 bash probe/local.sh   # for a tablet on the same network
# Settings: the settings of probe/start-server.sh, VIA_JAVA_OPTS (the Java
# options of ViaProxy), DIMDUMP_JAVA_OPTS (layer/dimdump.sh), PUBLIC_URL
# (the address of the site for the players; the default is
# http://HOST:PORT), GATE_PASSWORD (a password for the site, layer/gate.js),
# OPS (the names of the players who can use commands, with spaces).
#
# The direct client (protocol 709, client/build.sh):
#   CLIENT_DIR       the output of client/build.sh, in place of the release
#   GAME_PROXY_BIN   the executable of proxy/infinite_proxy.ex, or
#   BEAM_COM         beam.com, which runs proxy/infinite_proxy.ex
#   VIAPROXY=0       no ViaProxy (only the direct client can play)
# The game proxy listens on port 25567, behind the WebSocket address /mc.
# The file run/ready exists when the chain is ready.
# CLIENT_READY_FILE: if it has a value, the start waits until this file
# exists before it uses CLIENT_DIR and GAME_PROXY_BIN. The game server
# starts in the meantime.
# WAIT_PAGE_PID: a program that shows a page on PORT until the web server
# starts (deploy/play-session.sh). The start stops it.
# The start accepts the Minecraft EULA for the server (probe/start-server.sh).
set -u

ROOT=$(cd "$(dirname "$0")/.." && pwd)
RUN=$ROOT/run
LOGS=$RUN/logs
WEB=$RUN/web
HOST=${HOST:-127.0.0.1}
PORT=${PORT:-8080}

stop() {
  rm -f "$RUN/ready"
  # The game server saves the world when it gets the command "stop". Wait
  # until the save is complete, but not more than 60 seconds.
  if [ -p "$RUN/console.in" ] && pgrep -f 'server.jar nogui' > /dev/null; then
    timeout 3 bash -c 'echo stop > "$1"' _ "$RUN/console.in" 2>/dev/null
    for i in $(seq 1 60); do
      pgrep -f 'server.jar nogui' > /dev/null || break
      sleep 1
    done
  fi
  pkill -f "$RUN/console.in" 2>/dev/null
  pkill -f 'server.jar nogui' 2>/dev/null
  pkill -f 'ViaProxy.jar cli' 2>/dev/null
  pkill -f 'infinite[_-]proxy' 2>/dev/null
  pkill -f "server.js --prod $PORT" 2>/dev/null
  return 0
}

wait_port() {
  local n=0
  while [ $n -lt $(( $2 * 4 )) ]; do
    (exec 3<>"/dev/tcp/127.0.0.1/$1") 2>/dev/null && return 0
    sleep 0.25
    n=$((n + 1))
  done
  return 1
}


# Stop the start, and the other parts that run in the background.
fail() {
  echo "$*" >&2
  kill $(jobs -p) 2>/dev/null
  exit 1
}

# Wait for a part of the start that runs in the background.
wait_part() {
  wait "$1" || fail "A part of the start failed."
}

if [ "${1:-start}" = stop ]; then
  stop
  echo "Stopped."
  exit 0
fi

stop
PUBLIC_URL=${PUBLIC_URL:-http://$HOST:$PORT}
mkdir -p "$LOGS" "$WEB/public" "$RUN/via/plugins/Infinite"

# The parts of the start run at the same time where they can.

# 1. The files of the game, and the resource pack, which is made from them.
get_server() {
  bash "$ROOT/probe/start-server.sh" download > "$LOGS/server-get.log" 2>&1 || fail "The server file did not download. See $LOGS/server-get.log."
}
make_pack() {
  if [ ! -d "$RUN/game/assets" ]; then
    bash "$ROOT/probe/get-assets.sh" "$RUN/game" > "$LOGS/assets.log" 2>&1 || fail "The game files did not download. See $LOGS/assets.log."
  fi
  # The pack is made again only if the script or the game files changed.
  local pack_stamp
  pack_stamp=$(cat "$ROOT/layer/make-pack.js" "$RUN/game/version.json" 2>/dev/null | sha256sum)
  if [ "$(cat "$RUN/pack.stamp" 2>/dev/null)" != "$pack_stamp" ] || [ ! -f "$WEB/public/pack.zip" ]; then
    rm -rf "$RUN/pack" "$WEB/public/pack.zip" "$RUN/pack.stamp"
    node "$ROOT/layer/make-pack.js" "$RUN/game" "$RUN/pack" > "$LOGS/pack.log" 2>&1 || fail "The resource pack was not made. See $LOGS/pack.log."
    ( cd "$RUN/pack" && zip -q -r "$WEB/public/pack.zip" . ) || fail "The resource pack was not made."
    printf '%s' "$pack_stamp" > "$RUN/pack.stamp"
  fi
}

# 2. The browser client: a build of client/build.sh, or release 3.0.0 with
#    the SHA-256 of the file.
get_client() {
  if [ -n "${CLIENT_DIR:-}" ]; then
    [ -f "$CLIENT_DIR/server.js" ] || fail "The directory $CLIENT_DIR has no client."
    # The copy is skipped if the client did not change since the last start.
    # Then the web server starts sooner after a stop of the machine.
    local client_stamp
    client_stamp=$(cat "$CLIENT_DIR/server.js" "$CLIENT_DIR/dist/index.html" | sha256sum)
    if [ "$(cat "$WEB/client.stamp" 2>/dev/null)" != "$client_stamp" ] || [ ! -f "$WEB/server.js" ]; then
      rm -rf "$WEB/dist" "$WEB/server.js" "$WEB/client.stamp"
      cp -r "$CLIENT_DIR/dist" "$WEB/dist"
      cp "$CLIENT_DIR/server.js" "$WEB/server.js"
      printf '%s' "$client_stamp" > "$WEB/client.stamp"
    fi
  elif [ ! -f "$WEB/server.js" ]; then
    (
      cd "$WEB" || exit 1
      curl -fsSL -o self-host.zip https://github.com/zardoy/minecraft-web-client/releases/download/v3.0.0/self-host.zip || exit 1
      echo "626131a44e78e28aa13035e6c456d3d5477fd321710b8af7cc8da63a374c772e  self-host.zip" | sha256sum -c - || exit 1
      unzip -q -o self-host.zip
    ) > "$LOGS/web-get.log" 2>&1 || fail "The browser client did not download. See $LOGS/web-get.log."
  fi
  # The page script for the sky and the private settings (layer/page).
  bash "$ROOT/layer/page/install.sh" "$WEB" > "$LOGS/page-setup.log" 2>&1 || fail "The page was not prepared. See $LOGS/page-setup.log."
}

# 3. The game server. It sends the address of the resource pack to the client.
start_game() {
  export RESOURCE_PACK_URL="$PUBLIC_URL/pack.zip"
  export RESOURCE_PACK_SHA1=$(sha1sum < "$WEB/public/pack.zip" | cut -d' ' -f1)
  bash "$ROOT/probe/start-server.sh" > "$LOGS/start-server.log" 2>&1 || fail "The game server did not start. See $LOGS/start-server.log."
}

# The values of the overworld. This also gets the mappings and compiles the
# program, thus the first request of a player is not slow.
make_dimensions() {
  if [ ! -f "$RUN/dimdump/classes/infinite/DimDump.class" ] || ! grep -q '"format":2' "$RUN/dims/dim-0.json" 2>/dev/null; then
    bash "$ROOT/layer/dimdump.sh" "$RUN/dims" 0 > "$LOGS/dimdump.log" 2>&1 || fail "The dimension values were not made. See $LOGS/dimdump.log."
  fi
}

get_server & server_part=$!
make_pack & pack_part=$!
wait_part $pack_part
wait_part $server_part
start_game & game_part=$!
make_dimensions & dimensions_part=$!

if [ -n "${CLIENT_READY_FILE:-}" ]; then
  until [ -e "$CLIENT_READY_FILE" ]; do sleep 0.25; done
fi
get_client & wait_part $!

# The web hook gives the page script the values of each dimension. The
# gate must be the last hook, so that it sees each request first. Without
# a password, it only shows the page "The game starts".
export READY_FILE=$RUN/ready
HOOKS=(-r "$ROOT/probe/guard.js" -r "$ROOT/layer/web-hook.js" -r "$ROOT/layer/gate.js")
if [ -n "${WAIT_PAGE_PID:-}" ]; then
  kill "$WAIT_PAGE_PID" 2>/dev/null
  while kill -0 "$WAIT_PAGE_PID" 2>/dev/null; do sleep 0.1; done
fi
( cd "$WEB" && exec node "${HOOKS[@]}" server.js --prod "$PORT" --log ) > "$LOGS/web.log" 2>&1 &
wait_port "$PORT" 60 || fail "The browser client did not start. See $LOGS/web.log."

# 4. ViaProxy and the plugin, for the release client (1.21.4).
if [ "${VIAPROXY:-1}" != 0 ]; then
  (
    cd "$RUN/via" || exit 1
    if [ ! -f ViaProxy.jar ]; then
      curl -fsSL -o ViaProxy.jar https://github.com/ViaVersion/ViaProxy/releases/download/v3.4.14/ViaProxy-3.4.14.jar || exit 1
    fi
    echo "2894bbfb2f4342f8fde887af6c689313efd5b0e46a8006775eea0e21e2948ab5  ViaProxy.jar" | sha256sum -c - || exit 1
    # The block table comes from the data report of the server. The server
    # file does not change, thus the table is made one time.
    if [ ! -s plugins/Infinite/blockstates.txt ]; then
      ( cd "$RUN/server" && java ${DIMDUMP_JAVA_OPTS:-} -cp server.jar net.minecraft.data.Main --reports --output "$RUN/gen" ) > "$LOGS/gen.log" 2>&1
      node "$ROOT/layer/make-table.js" "$RUN/gen/reports/blocks.json" plugins/Infinite/blockstates.txt || exit 1
      rm -rf "$RUN/gen"
    fi
    if [ ! "$RUN/via/plugins/Infinite.jar" -nt "$ROOT/layer/plugin/src/infinite/InfinitePlugin.java" ]; then
      bash "$ROOT/layer/build-plugin.sh" "$RUN/via/ViaProxy.jar" "$RUN/via/plugins/Infinite.jar" || exit 1
    fi
  ) > "$LOGS/viaproxy-setup.log" 2>&1 || fail "ViaProxy or the plugin is not ready. See $LOGS/viaproxy-setup.log."
  (
    cd "$RUN/via" && exec java ${VIA_JAVA_OPTS:-} -jar ViaProxy.jar cli \
      --bind-address 127.0.0.1:25566 \
      --target-address 127.0.0.1:25565 \
      --target-version 20w14infinite \
      --auth-method NONE \
      --proxy-online-mode false
  ) > "$LOGS/viaproxy.log" 2>&1 &
  wait_port 25566 90 || fail "ViaProxy did not start. See $LOGS/viaproxy.log."
fi

# 5. The game proxy for the direct client (protocol 709).
GAME_PROXY=0
if [ -n "${GAME_PROXY_BIN:-}" ]; then
  "$GAME_PROXY_BIN" --listen 127.0.0.1:25567 --target 127.0.0.1:25565 > "$LOGS/proxy.log" 2>&1 &
  GAME_PROXY=1
elif [ -n "${BEAM_COM:-}" ]; then
  "$BEAM_COM" "$ROOT/proxy/infinite_proxy.ex" -- --listen 127.0.0.1:25567 --target 127.0.0.1:25565 > "$LOGS/proxy.log" 2>&1 &
  GAME_PROXY=1
fi
if [ "$GAME_PROXY" = 1 ]; then
  wait_port 25567 120 || fail "The game proxy did not start. See $LOGS/proxy.log."
fi
[ "${VIAPROXY:-1}" != 0 ] || [ "$GAME_PROXY" = 1 ] || fail "With VIAPROXY=0, the game proxy is necessary (GAME_PROXY_BIN or BEAM_COM)."
wait_part $dimensions_part
wait_part $game_part
for name in ${OPS:-}; do
  timeout 3 bash -c 'echo "op $1" > "$2"' _ "$name" "$RUN/console.in"
done
touch "$RUN/ready"

echo "Ready. Open this link in the browser:"
# The web hook changes the short address to the address of the game.
[ "$GAME_PROXY" = 0 ] || echo "$PUBLIC_URL/"
if [ "${VIAPROXY:-1}" != 0 ]; then
  echo "$PUBLIC_URL/?ip=127.0.0.1:25566&version=1.21.4&username=kid&proxy=$PUBLIC_URL&setting=serverResourcePacks:%22always%22"
fi
echo "Commands for the server console: echo 'op kid' > $RUN/console.in"
echo "Stop: bash probe/local.sh stop"
