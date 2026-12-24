# The game on Fly.io

The site runs on one machine of Fly.io. The machine starts when a person
opens the site, and stops some minutes after the last player leaves. The
world and the files of Mojang stay on a volume of 3 GB.

```
tablet -> https://<app>.fly.dev (Fly.io) -> one machine:
          web server with the password gate (layer/gate.js)
          -> WebSocket /mc -> game proxy (proxy/infinite_proxy.ex)
          -> the official 20w14infinite server
```

The browser client speaks protocol 709, the protocol of the server
(`client/README.md`). ViaProxy does not run on the machine.

## The cost

With a card, Fly.io gives $5 of use each month. For approximately 47
hours of play each month:

| Item                                   | Each month |
| -------------------------------------- | ---------- |
| machine performance-1x, 2 GB, 47 hours ($0.0458 each hour) | approx. $2.15 |
| volume, 3 GB                           | $0.45      |
| image of the stopped machine, 1.5 GB   | approx. $0.22 |
| traffic (estimate)                     | approx. $0.20 |

A machine that runs all month costs more than $5 ($33 for
performance-1x). A shared CPU (for example shared-cpu-2x) costs less, but
Fly.io gives it only 6.25% of a core after a short burst. The game server
then needs more than 6 minutes to start, and it is too slow to play. The game server
disconnects a player who does not move for 15 minutes
(`PLAYER_IDLE_TIMEOUT`). Then the machine can stop.

## The first deploy

1. Make an account on <https://fly.io> with the Free plan.
2. In the dashboard of Fly.io, make a deploy token for the organization.
3. In the repository on GitHub: Settings, Secrets and variables, Actions.
   Add two repository secrets:
   - `FLY_API_TOKEN`: the token from step 2.
   - `GATE_PASSWORD`: the password of the site, 8 or more characters.
4. Change the file `deploy/trigger` on a branch with the prefix `feat/` or
   `spike/`, and push. The workflow `deploy.yml` makes the app and the
   volume, and deploys. Its summary has the link for the tablet.

The first start of the machine downloads the files of Mojang to the
volume. It takes approximately 1 to 3 minutes. Later starts take
approximately 30 seconds. While the game starts, the site shows "The game
starts" and loads again by itself.

## The link

The link is `https://<app>.fly.dev/`. The web server changes it to the
address that joins the game. The version `1.15.9` in this address is the
name of protocol 709 in the client.

The site asks for the password one time. A cookie keeps the tablet signed
in for one year. Put the link on the home screen of the tablet.

## The settings

`fly.toml` has the app name (also the address), the region (`iad`,
Ashburn, Virginia), the size of the machine, and `OPS`. `deploy/Dockerfile` has the
memory options of the Java programs and the game settings
(`VIEW_DISTANCE`, `PLAYER_IDLE_TIMEOUT`, `MAX_PLAYERS`). A change of the
password: change the secret on GitHub and deploy again. The old cookies
then stop working.

## The image

`deploy/Dockerfile` has three main stages:

- `client` downloads the server file, makes its data report, and builds
  the client with `client/build.sh`. The server file stays in this stage.
  The client contains tables from the data report.
- `proxy` makes the game proxy one executable with beam.com v0.1.0-rc.8.
- The last stage has the scripts, the client, and the proxy.

The image is approximately 1.65 GB. With the release client and ViaProxy,
start the image with `VIAPROXY=1` and without `CLIENT_DIR`.

## How it works

`deploy/start.sh` is the start program of the container. It links the
directory `run` to the volume, starts the chain with `probe/local.sh`, and
watches the three parts. On the stop signal of Fly.io, the game server
saves the world. If a part stops, the machine starts again.

The image contains no file of Mojang. The start accepts the Minecraft EULA
for the server. A license of Minecraft: Java Edition is necessary.

## A play session on a GitHub runner

The workflow `play.yml` runs the game on a GitHub runner for some hours,
behind a quick tunnel of Cloudflare. It is for tests: a GitHub runner is
not a server for regular play. The terms of GitHub permit a runner only
for the production and the tests of the project in the repository.

1. In the Actions tab, select "play", then "Run workflow". Type the
   number of hours (1 to 5) and, if you want, a password.
2. Open the start page (see below), or open the link: after approximately
   10 seconds it is on the page Deployments of the repository ("play",
   then "View deployment"), and in the log of the step "Start the game
   and the tunnel".
3. The page shows "The game starts" and loads again by itself until the
   game is ready. This takes 40 to 50 seconds from "Run
   workflow". After a change in `client/`, `proxy/`, or the Dockerfile,
   it takes approximately 2 minutes.
4. To stop early, cancel the run. A new session also stops the session
   that runs. A session also stops after 30 minutes without a player.

The link has no long address: the site changes `/` to the address that
joins the game. `/?name=anna` joins with the name anna; the usual name is
kid. Each name has its own place and its own items in the world. If the
connection ends, the page loads again and joins again.

The password: the logs do not show it. Without a password, the site has
no gate, and each person with the link can open the game. In a public
repository, the page Deployments and the logs are public. The secret
`GATE_PASSWORD` is the password when the field is empty.

A push that changes the file `deploy/play` on a branch with the prefix
`feat/` or `spike/` also starts a session. The line `hours=N` in the file
sets the length. Change one more line (for example `session 7`) to start
a session with the same length again.

The game server saves the world at the end, also when the run is
cancelled. The next session loads it from the cache of GitHub Actions.
GitHub removes a cache that is not used for 7 days. The workflow
`keep.yml` reads the saved world and the built client each 3 days, thus
they stay. GitHub stops this schedule after 60 days without activity in
the repository. Then select Actions, "keep", "Enable workflow". The address
changes at each session.

The session does not use the image. The game server starts first, and at
the same time the workflow gets the browser client and the game proxy
from the cache. If they are not in the cache, the stages `client-files`
and `proxy-files` of the Dockerfile make them. They have no file of
Mojang: the build deletes the server file in the step that makes the data
report.

The status and the page reports of a session go to the branch
`debug/play`. The session deletes its deployment at the end.

### The start page

`docs/index.html` is a page with an address that does not change. Put it
on the home screen of the tablet. It asks GitHub for the session that
runs, waits until the game is ready, and joins with one tap. The tablet
keeps the name and the password of the player. The page sends the
password only to the session (a `trycloudflare.com` address).

The page can also start and stop a session. For this, the tablet needs a
token of GitHub, one time:

1. On the start page, open "For a parent", then "Make the token". GitHub
   shows its form with the name and the permission "Actions: Read and
   write".
2. At "Repository access", select "Only select repositories", and then
   only this repository. Make the token and copy it.
3. Put it in the field on the start page. Set the length of a session and,
   if you want, the password.

Then "Start the game" starts a session, waits 40 to 50 seconds, and joins.
The token stays in the storage of the browser on the tablet, and goes only
to `api.github.com`. A person with the token can start and stop the runs of
this repository, and delete runs and saved worlds. The token is valid for
one year. All pages of `<owner>.github.io` use the same storage, thus do
not put pages of other persons there. To remove the token: "Remove the
token from this device", and delete it in the settings of GitHub.

To turn it on, one time: in the repository on GitHub, Settings, Pages,
"Deploy from a branch", branch `main`, directory `/docs`. The address is
then `https://<owner>.github.io/<repository>/`. The page is public, as the
page Deployments is.

## A computer at home

This is the best way for regular play: the game always runs, the address
does not change, the world stays on the disk, and no other person can
open the site. The computer needs approximately 4 GB of memory, 2 or more
cores, and 10 GB of disk. In Proxmox, make a virtual machine with Debian.

1. Install Docker (<https://docs.docker.com/engine/install/debian/>) and
   Tailscale (<https://tailscale.com/download>). Sign in with
   `tailscale up`.
2. Get this repository and start the game. The first start builds the
   image and takes some minutes:

   ```
   git clone https://github.com/sntran/minecraft
   cd minecraft
   docker compose -f deploy/compose.yml up -d --build
   ```

3. Give the game an https address for your own devices:

   ```
   tailscale serve --bg 8080
   ```

4. Install Tailscale on the tablet, sign in with the same account, and
   open the address `https://<computer>.<network>.ts.net/`. Put it on the
   home screen.

An https address is necessary. With a plain address
(`http://192.168.x.x:8080`), the browser does not permit some functions,
and the world loads approximately two times slower (`FINDINGS.md`,
"Fifteenth test").

The start of the image with these settings was tested. The steps with
Tailscale were not tested. For a new version: `git pull`, and the command
of step 2 again. The world stays in the volume `data`.

## Tests

`node layer/gate-test.js` tests the password gate. The image was tested
with Docker in a work environment, with 2 GB of memory (`FINDINGS.md`,
"Eighth test" and "Eleventh test"). The first deploy to Fly.io was on
2026-12-14, with `flyctl deploy --remote-only --ha=false` from a work
environment: the remote builder made the image (1.2 GB). The first start
of the machine took approximately 1.5 minutes until the game was ready. A
test client and the browser client joined through the password gate.
