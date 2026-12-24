#!/usr/bin/env bash
# A play session on a GitHub runner, for tests on a phone or a tablet
# (.github/workflows/play.yml). The workflow runs it in four steps:
#
#   bash deploy/play-session.sh start   shows the page "The game starts",
#                                       starts the chain (probe/local.sh),
#                                       and starts a quick tunnel of
#                                       Cloudflare.
#   bash deploy/play-session.sh parts   builds the browser client and the
#                                       game proxy, if the cache does not
#                                       have them. The chain waits for them.
#   bash deploy/play-session.sh run     waits for the game, and then for
#                                       the end of the session.
#   bash deploy/play-session.sh end     stops the chain. The game server
#                                       saves the world.
#
# The session stops after MINUTES minutes, after IDLE_MINUTES minutes
# without a player, or when the file run/stop exists. The workflow keeps the world between sessions.
#
# The password of the site is the field "password" of "Run workflow", else
# the secret GATE_PASSWORD. The field goes from the event file to a mask of
# the log, thus the logs do not show it. Without a password, the site has no
# gate: each person with the link can open the game.
#
# The link goes to the deployment "play" (the page Deployments of the
# repository) and to the log of the step. The status and the page reports
# go to the branch debug/play. In a public repository, these are public.
set -u

ROOT=$(cd "$(dirname "$0")/.." && pwd)
RUN=$ROOT/run
PUB=$RUN/pub
PARTS=$RUN/parts
LOGS=$RUN/logs
MINUTES=${MINUTES:-50}
IDLE_MINUTES=${IDLE_MINUTES:-30}
mkdir -p "$PUB" "$PARTS" "$LOGS"
cd "$ROOT"

export GIT_AUTHOR_NAME="probe" GIT_AUTHOR_EMAIL="probe@users.noreply.github.com"
export GIT_COMMITTER_NAME="$GIT_AUTHOR_NAME" GIT_COMMITTER_EMAIL="$GIT_AUTHOR_EMAIL"

status() {
  echo "$(date -u +%T) $*" | tee -a "$PUB/status.txt"
}

publish() {
  local tree commit
  tree=$(for f in "$PUB"/*; do
    printf '100644 blob %s\t%s\n' "$(git hash-object -w "$f")" "$(basename "$f")"
  done | git mktree)
  commit=$(echo "$1" | git commit-tree "$tree")
  git push -q -f origin "$commit:refs/heads/debug/play" || echo "The push to debug/play failed." >&2
}

# The page until the web server starts. Then the web server shows its own
# page until the game is ready (layer/gate.js).
wait_page() {
  node -e '
    const page = "<!doctype html><meta charset=utf-8><meta name=viewport content=\"width=device-width\">" +
      "<meta http-equiv=refresh content=3><title>The game starts</title>" +
      "<body style=\"font:18px sans-serif;background:#222;color:#eee;padding:2em\">The game starts. This page loads again by itself."
    require("http").createServer((req, res) => {
      if (req.url === "/state") {
        res.writeHead(200, { "content-type": "application/json", "cache-control": "no-store", "access-control-allow-origin": "*" })
        return res.end("{\"ready\":false,\"password\":false}")
      }
      res.writeHead(503, { "content-type": "text/html", "cache-control": "no-store" })
      res.end(page)
    }).listen(8080, "127.0.0.1")
  ' > "$RUN/wait-page.log" 2>&1 &
  export WAIT_PAGE_PID=$!
}

# The chain, with the settings for a runner with 4 cores and 16 GB. It
# waits for the file run/parts/ready before it uses the client and the proxy.
start_chain() {
  if [ -n "${JAVA_HOME_17_X64:-}" ]; then
    export JAVA_HOME=$JAVA_HOME_17_X64 PATH=$JAVA_HOME_17_X64/bin:$PATH
  fi
  rm -f "$PARTS/ready" "$RUN/ready" "$RUN/chain.failed"
  (
    export GATE_PASSWORD VIAPROXY=0 VIEW_DISTANCE=4 MAX_PLAYERS=4 MOTD="Infinite dimensions"
    export SERVER_JAVA_OPTS="-Xms2G -Xmx4G" CLIENT_READY_FILE=$PARTS/ready
    export CLIENT_DIR=$PARTS/client GAME_PROXY_BIN=$PARTS/proxy/infinite-proxy.com
    nohup bash "$ROOT/probe/local.sh" || touch "$RUN/chain.failed"
  ) > "$LOGS/chain.log" 2>&1 &
}

# A GitHub deployment "play" with the link of the session. "deployment
# start LINK" makes it; "deployment end" deletes it. It needs
# GH_TOKEN with the permission "deployments: write".
deployment() {
  [ -n "${GH_TOKEN:-}" ] && [ -n "${GITHUB_REPOSITORY:-}" ] || return 0
  local id log_url="${GITHUB_SERVER_URL:-https://github.com}/$GITHUB_REPOSITORY/actions/runs/${GITHUB_RUN_ID:-}"
  if [ "$1" = start ]; then
    id=$(printf '{"ref":"%s","environment":"play","auto_merge":false,"required_contexts":[],"description":"Play session"}' "${GITHUB_SHA:-main}" |
      gh api -X POST "repos/$GITHUB_REPOSITORY/deployments" --input - --jq .id) || { echo "The deployment was not made." >&2; return 0; }
    echo "$id" > "$RUN/deployment-id"
    gh api -X POST "repos/$GITHUB_REPOSITORY/deployments/$id/statuses" -f state=success \
      -f environment_url="$2" -f log_url="$log_url" -f description="The session runs" > /dev/null ||
      echo "The status of the deployment was not set." >&2
    # Only the deployment of this session stays. GitHub deletes only an
    # inactive deployment, thus each old one is marked inactive first.
    for old in $(gh api "repos/$GITHUB_REPOSITORY/deployments?environment=play&per_page=100" --jq ".[] | select(.id != $id) | .id" 2>/dev/null); do
      gh api -X POST "repos/$GITHUB_REPOSITORY/deployments/$old/statuses" -f state=inactive > /dev/null 2>&1
      gh api -X DELETE "repos/$GITHUB_REPOSITORY/deployments/$old" > /dev/null 2>&1 ||
        echo "The old deployment $old was not deleted." >&2
    done
  else
    id=$(cat "$RUN/deployment-id" 2>/dev/null) || return 0
    gh api -X POST "repos/$GITHUB_REPOSITORY/deployments/$id/statuses" -f state=inactive \
      -f description="The session ended" > /dev/null 2>&1
    gh api -X DELETE "repos/$GITHUB_REPOSITORY/deployments/$id" > /dev/null 2>&1
    rm -f "$RUN/deployment-id"
  fi
}

start() {
  : > "$PUB/status.txt"
  status "Start. The session stops after $MINUTES minutes."
  if [ -d "$RUN/server/world" ]; then
    status "World: the world of the last session is back."
  else
    status "World: a new world."
  fi

  local typed=
  if [ -n "${GITHUB_EVENT_PATH:-}" ] && [ -f "$GITHUB_EVENT_PATH" ]; then
    typed=$(node -e 'const e = require(process.argv[1]); process.stdout.write(String((e.inputs && e.inputs.password) || ""))' "$GITHUB_EVENT_PATH")
  fi
  if [ -n "$typed" ]; then
    echo "::add-mask::$typed"
    GATE_PASSWORD=$typed
  fi
  if [ -n "${GATE_PASSWORD:-}" ]; then
    status "Password: on."
  else
    status "Password: off. Each person with the link can open the game."
  fi

  wait_page
  start_chain

  # cloudflared 2026.10.7, with the SHA-256 of the file.
  CF=$RUN/cloudflared
  curl -fsSL -o "$CF" https://github.com/cloudflare/cloudflared/releases/download/2026.10.7/cloudflared-linux-amd64
  if [ "$(sha256sum < "$CF" | cut -d' ' -f1)" != 1f99fb518b83dec2ba8d870a7cc991d82a77e6196295a3d2754ba17ab9f91872 ]; then
    status "cloudflared: the SHA-256 is wrong. No tunnel starts."
    publish "End the session"
    exit 1
  fi
  chmod +x "$CF"
  # A quick tunnel sometimes does not start. Then the script tries again,
  # up to 3 times. The tunnel stays after the end of this step.
  host=
  for attempt in 1 2 3; do
    nohup "$CF" tunnel --no-autoupdate --url http://127.0.0.1:8080 > "$RUN/tunnel.log" 2>&1 &
    pid=$!
    for i in $(seq 1 40); do
      host=$(grep -E -o '[a-z0-9-]+\.trycloudflare\.com' "$RUN/tunnel.log" | grep -v '^api\.' | head -n 1)
      [ -n "$host" ] && break 2
      sleep 1
    done
    kill "$pid" 2>/dev/null
    status "Tunnel: attempt $attempt did not start"
    tail -n 3 "$RUN/tunnel.log" | cut -c1-200 >> "$PUB/status.txt"
  done
  [ -n "$host" ] || { status "Tunnel: did not start"; publish "End the session"; exit 1; }
  # The web server changes the short address to the address of the game.
  link="https://$host/"
  # The link must show while the session runs. A summary of a step shows
  # only after the end of the job, thus the link goes to a deployment
  # "play" (the page Deployments of the repository) and to this log.
  echo "Open the game: $link"
  deployment start "$link"
  status "Tunnel: ready. The link is on the page Deployments of the repository."
  publish "Report the tunnel"
}

# Build a part, if the cache of the workflow did not have it.
parts() {
  local name
  for name in client proxy; do
    [ -n "$(ls -A "$PARTS/$name" 2>/dev/null)" ] && continue
    status "The $name: not in the cache. The build starts."
    docker build -q -f deploy/Dockerfile --target "$name-files" --output "$PARTS/$name" . > /dev/null || {
      status "The $name: the build failed"
      publish "End the session"
      exit 1
    }
  done
  chmod +x "$PARTS/proxy/infinite-proxy.com"
  touch "$PARTS/ready"
  status "The client and the proxy: ready"
}

# The game proxy has one connection to the game server (port 25565, 63DD in
# this table of the kernel) for each player.
has_player() {
  awk '$3 ~ /:63DD$/ && $4 == "01" { found = 1 } END { exit !found }' /proc/net/tcp
}

run() {
  local start n=0
  start=$(date +%s)
  END=$(( start + MINUTES * 60 ))
  until [ -f "$RUN/ready" ] || [ -f "$RUN/chain.failed" ] || [ $(( $(date +%s) - start )) -gt 300 ]; do sleep 0.5; done
  if [ -f "$RUN/ready" ]; then
    status "Game: ready"
  else
    status "Game: not ready"
    tail -n 5 "$LOGS/chain.log" "$LOGS/server.log" | cut -c1-300 >> "$PUB/status.txt"
    publish "End the session"
    exit 1
  fi
  publish "Report the game"

  local last_player
  last_player=$(date +%s)
  # Each 30 seconds: the page report of the phone and the log lines of the player.
  while [ "$(date +%s)" -lt "$END" ] && [ ! -e "$RUN/stop" ]; do
    sleep 5
    n=$((n + 1))
    if has_player; then
      last_player=$(date +%s)
    elif [ $(( $(date +%s) - last_player )) -ge $((IDLE_MINUTES * 60)) ]; then
      status "No player for $IDLE_MINUTES minutes. The session stops."
      break
    fi
    if [ $((n % 6)) -eq 0 ] && [ -f "$LOGS/page.log" ] && [ "$LOGS/page.log" -nt "$PUB/page-log.txt" ]; then
      tail -n 400 "$LOGS/page.log" > "$PUB/page-log.txt"
      grep -a -v -E 'moved too quickly|Preparing spawn' "$LOGS/server.log" | tail -n 30 | cut -c1-200 > "$PUB/server-log.txt"
      tail -n 30 "$LOGS/proxy.log" 2>/dev/null | cut -c1-200 > "$PUB/proxy-log.txt"
      free -m > "$PUB/memory.txt"
      publish "Report the page log"
    fi
  done
}

end() {
  # The start can still run, if the session was cancelled early.
  pkill -f 'probe/(local|start-server)\.sh' 2>/dev/null
  bash "$ROOT/probe/local.sh" stop
  deployment end
  status "End."
  publish "End the session"
}

case "${1:-}" in
  start|parts|run|end) "$1" ;;
  *) echo "Usage: bash deploy/play-session.sh start|parts|run|end" >&2; exit 2 ;;
esac
exit 0
