# The layer for the special blocks

The browser client is a client of release 1.21.4. ViaProxy translates
between this client and the 20w14infinite server. ViaProxy replaces each
block that the release does not have with an ordinary block. For example,
`book_box` becomes `bookshelf`. Then the special blocks look wrong.

This layer keeps the special blocks. It has three parts.

## 1. The carrier blocks (`carriers.json`)

Each special block gets a carrier. A carrier is a block that release 1.16
has and that the snapshot does not have. Thus a carrier can not occur in
a world of the snapshot for a different reason.

| Special block      | Carrier                                              |
| ------------------ | ---------------------------------------------------- |
| `book_box`         | four blocks of the polished blackstone family        |
| `ant`              | `blackstone` and three other blocks                  |
| `cursor`           | `quartz_bricks`                                      |
| `zone`             | the double `blackstone_slab`                         |
| `netherite_stairs` | `blackstone_stairs`                                  |

`book_box` and `ant` have a direction. Each direction has its own carrier.

## 2. The plugin for ViaProxy (`plugin/`)

`make-table.js` makes the file `blockstates.txt` from the data report of
the server. The plugin reads the file and changes the replacements in
ViaProxy.

The plugin also answers the keep-alive packets of the server. The server
sends one each 15 seconds and ends the connection ("Timed out") if the
last one has no answer. The browser client can not answer while it builds
a large dimension. The plugin sends the answer to the server immediately,
gives the packet to the client, and stops the answer of the client.

```sh
NODE_PATH=probe/node_modules node layer/make-table.js blocks.json blockstates.txt
bash layer/build-plugin.sh ViaProxy.jar Infinite.jar
```

Put `Infinite.jar` in the directory `plugins` of ViaProxy. Put
`blockstates.txt` in the directory `plugins/Infinite`.

## 3. The resource pack (`make-pack.js`)

The pack gives each carrier the block states, the models, and the
textures of its special block. The script copies these files from the
files of the game.

```sh
node layer/make-pack.js <game files> <output directory>
```

The pack contains files of the game. A license of Minecraft: Java Edition
is necessary. Do not put the pack in the repository.

The game server sends the address of the pack to the client
(`resource-pack` in `server.properties`).

## 4. The values of a dimension (`dimdump.sh`)

The sky, the fog, and the light of a dimension come from its number. The
client of the original game calculates them. The browser client does not
know them.

```sh
bash layer/dimdump.sh <output directory> <dimension>...
```

A dimension is a text as in the command `/warp`, or the number in the
network protocol. The client gets this number in the world name, for
example `minecraft:overworld1233831990`. The word `special` is for all
the dimensions that have their own class in the game.

The result for each dimension is the file `dim-<number>.json`. It has
the fields of the dimension object, the results of its functions, and
the colors of each biome. `FINDINGS.md` has the list.

The script uses the client file of the game and the mappings of Mojang.
A license of Minecraft: Java Edition is necessary. The files stay in the
directory `run`. Run `probe/start-server.sh` or `probe/local.sh` first,
because the libraries come from the server file.

## 5. The page script and the web hook (`page/infinite.js`, `web-hook.js`)

The page script runs in the page of the browser client, before the
scripts of the client. The source of the client has no changes.
`page/install.sh` prepares the client. The two session scripts run it
before the web server starts:

- It copies the script to the directory `public` of the web server and
  adds one line to `dist/index.html`:
  `<script src="/infinite.js"></script>`.
- It copies `page/config.json` to `public/config.json`. The web server
  merges this file into the configuration of the client. The file turns
  off the skins (they send the player name to `playerdb.co`), the
  performance reports, the error reports, and the music (from
  `raw.githubusercontent.com`). The settings menu can not turn them on
  again. The file also removes the lists of public servers and proxies,
  and the GitHub and Discord buttons of the pause menu. The value
  `allowAutoConnect` permits the part `autoConnect=1` of the address: the
  client then joins without a click, and joins again if the connection
  ends.
- It removes the script of a visitor statistics service
  (`cloud.umami.is`) from `dist/index.html`.

The web server reads `public/config.json` one time, at its start. After
a change of the file, start the web server again.

With these changes, a test in the headless Chromium (a login, a second
player near, 52 seconds) found no request to a host outside the
computer. Before the changes, the page contacted `cloud.umami.is`,
`playerdb.co`, `textures.minecraft.net`, and `raw.githubusercontent.com`.

The script reads the dimension number from the world name in the packets
`login` and `respawn`. It gets `/dims/dim-<number>.json` from the web
server. Then it changes these things in the client:

- The time: it changes each time packet to the time of the overworld
  that gives the same angle of the sun. Thus the sky, the stars, and the
  light of the blocks all use the day of the dimension.
- The color of the fog.
- The size and the tint of the sun and the moon.
- The height of the clouds.
- The light: if the dimension has no sky light and its ambient light is
  more than one half, the blocks get full light.

It also shows the text "Loading the dimension ..." until the 9 columns
around the player are ready. It changes the address of the resource pack
to the site of the page, because the server does not know this address.

With the direct client (`client/README.md`), the script also sends the
generated biomes of the dimension and their colors to the mesher workers,
and it takes the sky color and the fog from the biome where the player is.
The fog of the game is, for each color part, a + b * (the fog color of the
biome). The values have samples for black and for white, thus the script
computes the exact fog of each biome.

If the client builds the sections of a dimension slowly, the script sets
the render distance to 2 (`client/README.md`, "A heavy dimension").

The values of a dimension have a format number (`format`, now 2: with the
colors of grass and leaves). The web hook makes a file of an older format
again.

The web hook is a file for `node -r`. It adds the address
`/dims/dim-<number>.json` to the web server of the browser client. If the
file does not exist, `dimdump.sh` makes it. The hook starts this program
one time, when the game is ready, and keeps it. A new dimension then takes
approximately 0.1 seconds. The hook also changes the short address `/` to
the address that joins the game.

```sh
node -r probe/guard.js -r layer/web-hook.js server.js --prod 8080
```

The page script also sends a report to the address `/infinite-log` of
the web hook: the device, the memory and the longest pause of the page
each 2 seconds, and each event that can end a game (an end of the
connection, an error, a lost graphics context). The hook writes the
report to `run/logs/page.log`. A play session puts the last lines on
the branch `debug/play` each 30 seconds (`page-log.txt`). The report has
the player name and no other data of a person.

The script uses internal names of release 3.0.0 of the browser client
(`world.skyboxRenderer`, `world.worldRendererConfig`). A different
release can change them.

## Limits

- The book box has four textures in the game. The browser client uses
  only the first one.
- An item of a special block shows as the item of the ordinary block.
- `neither_portal` shows as `nether_portal`.
- The color of the sky, the grass, and the water comes from the biome.
  The client does not get the biomes of the snapshot, thus these colors
  are those of plains.
- The light map, the tint of blocks, and the end sky are not done. A
  dimension with no sky light and a low ambient light is too dark.
- The look is not compared with the original game.
