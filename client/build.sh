#!/usr/bin/env bash
# Build the browser client (minecraft-web-client 3.0.0) for protocol 709.
#
# 1. Clone the source of the client (release 3.0.0) and of its renderer
#    (minecraft-renderer 0.1.145).
# 2. Install the dependencies with pnpm. If codeload.github.com does not
#    answer, the script serves the GitHub dependencies of the lock files
#    from a local copy that git makes.
# 3. Build the workers of the renderer with the patches of
#    client/renderer-patches, and put them in place of the prebuilt
#    workers in the dependencies of the client. Put the changed source files
#    of the renderer there too: the client compiles the part of the renderer
#    that runs in the page from its source.
# 4. Add the version 1.15.9 (protocol 709) to minecraft-data, with the tables
#    of the official server (client/make-mcdata.js).
# 5. Apply the patches of client/patches.
# 6. Build, and bundle the web server, as the release workflow of the client
#    does. The output has the same files as self-host.zip: dist/ and
#    server.js.
#
# Usage: bash client/build.sh <reports directory> <output directory> [work directory]
# The reports come from the server file:
#   java -cp server.jar net.minecraft.data.Main --reports --output <dir>
# The output contains tables that come from the server file. Do not put it
# in the repository.
set -euo pipefail

HERE=$(cd "$(dirname "$0")" && pwd)
REPORTS=$(cd "$1" && pwd)
OUT=$2
WORK=${3:-$(mktemp -d)}
mkdir -p "$WORK" "$OUT"
OUT=$(cd "$OUT" && pwd)
WORK=$(cd "$WORK" && pwd)
MIRROR=$WORK/mirror
mirror_pid=
trap 'if [ -n "$mirror_pid" ]; then kill "$mirror_pid" 2>/dev/null || true; fi' EXIT

# Clone a repository at a tag, and check the commit of the tag.
checkout () {
  local url=$1 tag=$2 commit=$3 dir=$4
  [ -d "$dir/.git" ] || git clone -q --depth 1 --branch "$tag" "$url" "$dir"
  [ "$(git -C "$dir" rev-parse HEAD)" = "$commit" ] || { echo "The tag $tag of $url is not the commit $commit." >&2; exit 1; }
  git -C "$dir" checkout -q -- .
  # The new files of the patches of an earlier build.
  git -C "$dir" clean -fdq -- src
}

# Install the dependencies of the project in the current directory. The
# GitHub dependencies come from a local copy if codeload does not answer.
install () {
  local first entry owner repo sha target clone
  first=$(grep -m 1 -o 'https://codeload.github.com/[^/]*/[^/]*/tar.gz/[0-9a-f]\{40\}' pnpm-lock.yaml || true)
  if [ -n "$first" ] && [ "$(curl -s -o /dev/null -m 20 -w '%{http_code}' "$first")" != 200 ]; then
    echo "client: codeload.github.com does not answer; a local copy serves the GitHub dependencies."
    mkdir -p "$MIRROR/out"
    grep -o 'codeload.github.com/[^/]*/[^/]*/tar.gz/[0-9a-f]\{40\}' pnpm-lock.yaml | sort -u | while read -r entry; do
      owner=$(echo "$entry" | cut -d/ -f2)
      repo=$(echo "$entry" | cut -d/ -f3)
      sha=$(echo "$entry" | cut -d/ -f5)
      target=$MIRROR/out/$owner/$repo/tar.gz/$sha
      [ -s "$target" ] && continue
      clone=$MIRROR/repos/$owner-$repo
      if [ ! -d "$clone" ]; then
        git init -q "$clone"
        git -C "$clone" remote add origin "https://github.com/$owner/$repo"
      fi
      git -C "$clone" fetch -q --depth 1 origin "$sha"
      mkdir -p "$(dirname "$target")"
      git -C "$clone" archive --format=tar --prefix="$repo-$sha/" "$sha" | gzip -n > "$target"
    done
    if [ -z "$mirror_pid" ]; then
      node -e '
        const http = require("http"), fs = require("fs"), path = require("path")
        const root = path.resolve(process.argv[1])
        http.createServer((req, res) => {
          const file = path.join(root, decodeURIComponent(req.url.split("?")[0]))
          if (!file.startsWith(root + path.sep) || !fs.existsSync(file)) { res.writeHead(404); return res.end() }
          res.writeHead(200, { "content-type": "application/x-gzip" })
          fs.createReadStream(file).pipe(res)
        }).listen(9777, "127.0.0.1")
      ' "$MIRROR/out" &
      mirror_pid=$!
      sleep 1
      kill -0 "$mirror_pid" 2>/dev/null || { echo "The local copy did not start: port 9777 is in use." >&2; exit 1; }
      # The local copy must not go through an HTTP proxy.
      export no_proxy="127.0.0.1,localhost${no_proxy:+,$no_proxy}" NO_PROXY="127.0.0.1,localhost${NO_PROXY:+,$NO_PROXY}"
      export npm_config_noproxy="$no_proxy"
    fi
    sed -i 's|https://codeload.github.com/|http://127.0.0.1:9777/|g' pnpm-lock.yaml
  fi
  pnpm install --frozen-lockfile --config.manage-package-manager-versions=false
  # Put the lock file back, so that the patches apply to a clean tree.
  git checkout -q -- pnpm-lock.yaml
}

# The renderer: its workers with the patches.
checkout https://github.com/zardoy/minecraft-renderer v0.1.145 e9068274b955fae5d48f7c78df56e6064a1eeec0 "$WORK/renderer"
cd "$WORK/renderer"
install
for patch in "$HERE"/renderer-patches/*.patch; do
  git apply "$patch"
done
node scripts/buildMesherWorker.mjs

# The client.
checkout https://github.com/zardoy/minecraft-web-client v3.0.0 784a19e8bacde392156fcf9897011edaf4d3efe2 "$WORK/mwc"
cd "$WORK/mwc"
install

RENDERER=$(node -p "require('path').dirname(require.resolve('minecraft-renderer/package.json'))")
[ "$(node -p "require('$RENDERER/package.json').version")" = 0.1.145 ] || { echo "The client does not use minecraft-renderer 0.1.145." >&2; exit 1; }
for worker in mesherWasm.js mesher.js lightOwnerWorker.js; do
  # A new file: the files of the pnpm store are hard links.
  rm -f "$RENDERER/dist/$worker"
  cp "$WORK/renderer/dist/$worker" "$RENDERER/dist/$worker"
done
git -C "$WORK/renderer" ls-files --modified --others --exclude-standard -- src | while read -r file; do
  rm -f "$RENDERER/${file:?}"
  mkdir -p "$(dirname "$RENDERER/$file")"
  cp "$WORK/renderer/$file" "$RENDERER/$file"
done

MCDATA=$(node -p "require('path').dirname(require.resolve('minecraft-data/package.json'))")
node "$HERE/make-mcdata.js" "$REPORTS" "$MCDATA" 1.15.9

for patch in "$HERE"/patches/*.patch; do
  git apply "$patch"
done

# The build makes the bundle of minecraft-data only if it does not exist.
rm -f generated/minecraft-data-optimized.json generated/mc-data-compressed.js
LOCAL_CONFIG_FILE=config.mcraft-only.json pnpm build
pnpm esbuild server.js --bundle --platform=node --outfile=bundled-server.js --define:process.env.NODE_ENV="'production'"

rm -rf "$OUT/dist" "$OUT/server.js"
cp -r dist "$OUT/dist"
cp bundled-server.js "$OUT/server.js"
echo "client: built to $OUT (protocol 709 as version 1.15.9, with the patched renderer)"
