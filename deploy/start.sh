#!/usr/bin/env bash
# The start program of the container on Fly.io.
# It keeps all the files of the chain on the volume (DATA_DIR), starts the
# chain with probe/local.sh, and stays until a stop signal comes. On the
# stop signal, the game server saves the world before the machine stops.
# If a part of the chain stops, the program stops the other parts and
# exits with an error, and Fly.io starts the machine again.
#
# The start accepts the Minecraft EULA for the server (probe/start-server.sh).
# A license of Minecraft: Java Edition is necessary for the files of Mojang.
set -u

APP=$(cd "$(dirname "$0")/.." && pwd)
DATA=${DATA_DIR:-/data}

# A play session on a GitHub runner can run without a password
# (OPEN_SITE=1). On Fly.io, the site must have a password.
if [ -z "${GATE_PASSWORD:-}" ] && [ "${OPEN_SITE:-0}" != 1 ]; then
  echo "The secret GATE_PASSWORD has no value. The site must have a password." >&2
  exit 1
fi
if [ -z "${PUBLIC_URL:-}" ] && [ -n "${FLY_APP_NAME:-}" ]; then
  export PUBLIC_URL="https://$FLY_APP_NAME.fly.dev"
fi

mkdir -p "$DATA/run"
if [ ! -L "$APP/run" ]; then
  rm -rf "$APP/run"
  ln -s "$DATA/run" "$APP/run"
fi

stopping=0
finish() {
  stopping=1
  echo "start: a stop signal came. The world is saved."
  bash "$APP/probe/local.sh" stop
  exit 0
}
trap finish TERM INT

# The start of the chain runs in the background, so that a stop signal
# can come at each time.
bash "$APP/probe/local.sh" &
wait $! || [ "$stopping" = 1 ] || {
  echo "start: the chain did not start." >&2
  tail -n 20 "$APP"/run/logs/*.log 2>/dev/null | cut -c1-300 >&2
  bash "$APP/probe/local.sh" stop
  exit 1
}

# The parts that must run.
parts=('server.jar nogui' 'server.js --prod')
[ "${VIAPROXY:-1}" != 0 ] && parts+=('ViaProxy.jar cli')
[ -n "${GAME_PROXY_BIN:-}${BEAM_COM:-}" ] && parts+=('infinite[_-]proxy')

while true; do
  for part in "${parts[@]}"; do
    if ! pgrep -f "$part" > /dev/null; then
      echo "start: the part \"$part\" stopped." >&2
      bash "$APP/probe/local.sh" stop
      exit 1
    fi
  done
  sleep 10 &
  wait $!
done
