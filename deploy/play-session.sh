#!/usr/bin/env bash
# A play session of the Fly.io image on a GitHub runner, for tests on a
# phone or a tablet (.github/workflows/play.yml). The workflow runs it two
# times:
#
#   bash deploy/play-session.sh tunnel   starts a quick tunnel of Cloudflare
#                                        and a small page "The game starts",
#                                        and puts the link on debug/play.
#   bash deploy/play-session.sh run      runs the image (the workflow builds
#                                        it between the two steps), like
#                                        Fly.io does, until the end.
#
# The session stops after MINUTES minutes, or when the file run/stop
# exists. The workflow keeps the world between sessions.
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
DATA=$RUN/data
MINUTES=${MINUTES:-50}
mkdir -p "$PUB" "$DATA"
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

# The page while the image builds and the game starts. The web server of
# the image replaces it, and then the gate shows its own page until the
# game is ready.
wait_page() {
  node -e '
    const page = "<!doctype html><meta charset=utf-8><meta name=viewport content=\"width=device-width\">" +
      "<meta http-equiv=refresh content=5><title>The game starts</title>" +
      "<body style=\"font:18px sans-serif;background:#222;color:#eee;padding:2em\">The game starts. This page loads again by itself."
    require("http").createServer((req, res) => {
      res.writeHead(503, { "content-type": "text/html", "cache-control": "no-store" })
      res.end(page)
    }).listen(8080, "127.0.0.1")
  ' > "$RUN/wait-page.log" 2>&1 &
  echo $! > "$RUN/wait-page.pid"
}

# A GitHub deployment "play" with the link of the session. "deployment
# start LINK" makes it; "deployment end" marks it as inactive. It needs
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
    rm -f "$RUN/deployment-id"
  fi
}

tunnel() {
  : > "$PUB/status.txt"
  status "Start. The session stops after $MINUTES minutes."
  if [ -d "$DATA/run/server/world" ]; then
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
  # The run step reads the password from this file.
  (umask 077; printf '%s' "${GATE_PASSWORD:-}" > "$RUN/gate-password")

  wait_page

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
  echo "$host" > "$RUN/host"
  game=$(node -p 'encodeURIComponent(process.argv[1])' "wss://$host/mc")
  link="https://$host/?ip=$game&version=1.15.9&username=kid&setting=serverResourcePacks:%22always%22"
  # The link must show while the session runs. A summary of a step shows
  # only after the end of the job, thus the link goes to a deployment
  # "play" (the page Deployments of the repository) and to this log.
  echo "Open the game: $link"
  deployment start "$link"
  status "Tunnel: ready. The link is on the page Deployments of the repository."
  publish "Report the tunnel"
}

run() {
  local start host
  start=$(date +%s)
  END=$(( start + MINUTES * 60 ))
  host=$(cat "$RUN/host")
  GATE_PASSWORD=$(cat "$RUN/gate-password")

  if ! docker image inspect infinite > /dev/null 2>&1; then
    status "Image: the build failed"
    publish "End the session"
    exit 1
  fi
  status "Image: ready"

  kill "$(cat "$RUN/wait-page.pid")" 2>/dev/null
  sleep 1
  # The password goes to the container in a file, not on the command line.
  (umask 077; printf 'GATE_PASSWORD=%s\nOPEN_SITE=1\n' "$GATE_PASSWORD" > "$RUN/container.env")
  docker run -d --name infinite --memory 2g --memory-swap 2560m -p 127.0.0.1:8080:8080 -v "$DATA:/data" \
    --env-file "$RUN/container.env" -e PUBLIC_URL="https://$host" infinite > /dev/null
  rm -f "$RUN/container.env"
  for i in $(seq 1 240); do
    [ -f "$DATA/run/ready" ] && break
    sleep 1
  done
  if [ -f "$DATA/run/ready" ]; then
    status "Game: ready after $(( $(date +%s) - start )) s"
  else
    status "Game: not ready"
    docker logs infinite 2>&1 | grep -v -E 'https?://' | tail -n 20 | cut -c1-300 >> "$PUB/status.txt"
  fi
  publish "Report the game"

  # Each 30 seconds: the page report of the phone and the log lines of the player.
  n=0
  while [ "$(date +%s)" -lt "$END" ] && [ ! -e "$RUN/stop" ]; do
    sleep 5
    n=$((n + 1))
    if [ $((n % 6)) -eq 0 ] && [ -f "$DATA/run/logs/page.log" ] && [ "$DATA/run/logs/page.log" -nt "$PUB/page-log.txt" ]; then
      tail -n 400 "$DATA/run/logs/page.log" > "$PUB/page-log.txt"
      grep -a -v -E 'moved too quickly|Preparing spawn' "$DATA/run/logs/server.log" | tail -n 30 | cut -c1-200 > "$PUB/server-log.txt"
      tail -n 30 "$DATA/run/logs/proxy.log" 2>/dev/null | cut -c1-200 > "$PUB/proxy-log.txt"
      docker stats --no-stream --format '{{.MemUsage}}' infinite > "$PUB/memory.txt" 2>/dev/null
      publish "Report the page log"
    fi
  done

  docker stop -t 90 infinite > /dev/null
  deployment end
  status "End."
  publish "End the session"
}

case "${1:-}" in
  tunnel) tunnel ;;
  run) run ;;
  end) deployment end ;;
  *) echo "Usage: bash deploy/play-session.sh tunnel|run|end" >&2; exit 2 ;;
esac
exit 0
