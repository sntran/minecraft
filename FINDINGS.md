# Test results

Date: 2026-11-26. Workflow run: 45843887145.

## Goal

I want to play the 20w14infinite snapshot in a browser on a tablet.
The plan is to keep the official server and to change only the client.
This test shows if a browser client can speak to the official server.

## What the test did

1. The runner downloaded the official 20w14infinite server from Mojang.
   The script checked the SHA-1 of the file.
2. The server started in offline mode with Java 8.
3. A test client connected with the `minecraft-protocol` library.
   The client used the protocol data of the snapshot 20w13b (protocol 709).
4. Server commands made a nether portal and put a written book into it.
5. The test client went through the portal. Then it used `/warp`.

## What works

- The login works. The server sent 225 chunks. The first run had 0 errors.
- A written book changes the portal blocks. The new blocks have the block
  entity `minecraft:neither` and a `Dimension` number.
- The portal moves the player to the new dimension. The client gets a
  `respawn` packet with the dimension number as a 32-bit integer.
- `/warp ant` and `/warp library` work. The chunks contain the `ant`
  block and the `book_box` block.

## What is wrong in the client data

- The name `20w14infinite` gives the data of release 1.16. Use `20w13b`.
- The block state numbers are wrong for 737 of 747 blocks. The library
  uses the block table of release 1.16.1. The correct table comes from
  the data report of the server (`net.minecraft.data.Main --reports`).
- The library does not have 9 blocks: `soul_fire_torch`,
  `soul_fire_wall_torch`, `netherite_stairs`, `cursor`, `zone`, `ant`,
  `neither_portal`, `soul_fire_lantern`, `book_box`.
- The library does not have 8 items: `air`, `soul_fire_torch`,
  `soul_fire_lantern`, `netherite_stairs`, `book_box`, `footprint`,
  `cursor`, `fine_item`.
- The library does not have 3 biomes: `between`, `shapes`, `busy`.
  The new dimensions also use biome numbers that no table has
  (for example 127 and 130).
- The chunk format is the format of release 1.15. The library selects
  the format of release 1.16. Then some blocks of the overworld are wrong.

## Not tested

- The second run did not report its error count before the run stopped.
  The log lines that I read showed no error.
- No browser client connected to the server.
- The sky, the fog, and the colors of the new dimensions. The original
  client calculates these values.
- The speed on a tablet.

## Second test: a browser client through ViaProxy

Date: 2026-11-26. Workflow run: 45849627831.

ViaProxy 3.4.14 translates between the 20w14infinite server and a client
of release 1.21.4. The browser client is minecraft-web-client 3.0.0. It
has no changes.

What works:

- A test client of release 1.21.4 logs in through ViaProxy. The blocks of
  the overworld are correct.
- `/warp library` and `/warp ant` move the test client to the two
  dimensions.
- A headless Chrome on the runner opens the browser client and logs in.
  The screenshots show the overworld and the library dimension.
- A quick tunnel of Cloudflare gives a link to the browser client.

What is different from the original game:

- ViaProxy replaces the special blocks with blocks of the release. For
  example, `book_box` becomes `bookshelf`.
- The client gets the type `overworld` for each dimension. Thus the sky
  and the fog of the new dimensions are those of the overworld.

Not tested:

- A written book in a portal, from the browser client.
- The touch controls and the speed on a tablet. The headless Chrome has
  no graphics hardware, so its speed (1 to 4 frames each second) tells
  nothing about a tablet.

## Third test: the special blocks keep their look

Date: 2026-11-26. Workflow runs: 45854462753 (record), 45861327669.

I did not change the browser client. A build of the browser client from
its source is slow to test, and the client that is not changed accepts a
resource pack. The layer in the directory `layer` does the work:

- A plugin changes the replacements of the special blocks in ViaProxy.
- A resource pack gives the replacement blocks the look of the special
  blocks. The session makes the pack from the files of the game.

What works:

- The library dimension shows the book boxes with their texture.
- The ant dimension shows the ant block with its texture.
- `/warp mango` and a written book with the text "mango" give the same
  dimension (1233831990).
- ViaProxy puts the dimension number in the world name. The client of
  release 1.21.4 gets the name `minecraft:overworld1233831990`.

Problems that I found:

- The browser client does not show a block if a name in the pack starts
  with `minecraft:`. The pack generator removes the prefix.
- A command from the server console acts in the overworld. A teleport
  from the console moves a player out of its dimension.
- The book box has four textures in the game. The browser client uses
  only the first one.
- One screenshot of the ant dimension shows three ant blocks. I did not
  find the cause. Possibly the client keeps the old positions of the ant.
- In the mango dimension, some ground is dark. I did not find the cause.

## The sky and the color of the world

The server has the data. The command `/debugdim` writes the files
`world/debug/dim-<number>.json` and `world/debug/biome-<number>.json`.
For the mango dimension the file has these values:

- `foggy`: true
- `fogA` and `fogB`: two colors
- `tickPerDay`: the length of a day
- `shade`: the brightness of each side of a block

The mappings of Mojang show more values in the server file, in the class
`DimensionGenerator$GeneratedDimension`: `sunSize`, `sunTint`,
`moonSize`, `moonTint`, `cloudHeight`, `lightmapNoise`, `tintVariants`,
`endSky`, `fixedTime`. The command does not write these values. A small
program in the server process can read them. The 40 special dimensions
(`G01` to `G40`) have their own rules in the server file.

Not done: the browser client does not use these values.

## Fourth test: the complete chain on one computer

Date: 2026-11-26. No workflow run. The work environment of this test can
connect to the hosts of Mojang. Thus the game server, ViaProxy, the
browser client, and a headless Chromium all ran on one computer.
`probe/local.sh` starts the chain. One test takes seconds, not 10 minutes.

The game server starts with Java 21. Java 8 is not necessary.

### The crash after `/warp sos`: the memory of the client

The cause is the browser client. It is not the server and not ViaProxy.

- A test client of release 1.21.4 goes to "sos" (dimension 2021194849)
  through ViaProxy with no error in `server.log` and `viaproxy.log`.
- In the headless Chromium, the memory of the page goes from 400 MB to
  1600 MB in 40 seconds after `/warp sos`. One measurement was 2281 MB.
- The client holds 11.5 million triangles (787 MB of geometry) for only
  49 chunks, at a render distance of 3.
- The world of "sos" is solid from the bottom to the top (16 sections in
  each chunk), and it has many blocks that are not full cubes: stacks of
  `oak_slab`, glass panes, fences. The client draws each face of these
  blocks.
- The mango dimension uses 213 MB in the same test.
- A second problem: when the player logs in while it is in "sos", the
  client is busy for more than 30 seconds, and the server ends the
  connection ("Timed out").

A phone or a budget tablet stops a page at this size. No fix is tested.
Possible changes: a smaller render distance in the client, a smaller
`view-distance` on the server, or a change in the mesher of the client
(this needs a build from its source).

### The dark ground: the dimension has no sky light

A direct client of protocol 709 shows the light packets of the server.
For the mango dimension and for "sos", the server sends no sky light
(the sky light mask is 0). For the ant dimension, it sends sky light.
ViaProxy does not change the light.

Each generated dimension has a random value for the sky light and a
random value for the ambient light (the field `brightnessRamp`). For
mango, the darkest value of `brightnessRamp` is 0.98. Thus the original
game shows the mango dimension almost fully bright. The browser client
thinks that each dimension is the overworld with sky light. It gets the
sky light 0, and it shows the ground dark.

### The three ant blocks: a display problem of the client

The world has one ant. A test client that looks for the carrier blocks
each 3 seconds always finds one. The browser client also has one ant in
its world data, but its screen shows two more ant blocks that do not go
away. The fade of the chunks (`chunkFadeMs`) is not the cause: the old
ant blocks stay with the value 0. Possibly the mesh workers of the
client lose block changes that come while the chunks load. I did not
prove this.

One more fact: after a change of dimension, the world data of the browser
client had 369 chunk columns, not 169. It keeps the columns of the old
dimension when the two dimensions do not use the same positions.

### The biomes

The server sends a biome number for each position: 130 in the mango
dimension, 127 in the ant dimension, 1120533323 in "sos". The numbers of
generated biomes are random and large. The colors of the sky, the fog,
and the water come from the biome. ViaProxy changes each of these biomes
to plains, thus the client can not know these colors. No fix is tested.
Release 1.21.4 lets a server define biomes with colors, but only in the
configuration phase of the connection.

### All the values of a dimension: `layer/dimdump.sh`

No program in the server process is necessary. The values of a dimension
come only from its number. `layer/dimdump/DimDump.java` makes the
dimension object with the classes of the game and writes its values as
JSON. It finds the classes by their names in the mappings of Mojang. It
does not start the game.

```sh
bash layer/dimdump.sh run/dims mango 2021194849 special
```

- The fields agree with the file of `/debugdim` for "sos" (`fogA`,
  `fogB`, `tickPerDay`).
- The server file has the fields, but it does not have the functions for
  the fog, the sky, and the light map. The client file has them. Thus the
  program uses the client file.
- The result has: the sky light, `brightnessRamp`, `fixedTime`,
  `ticksPerDay`, `endSky`, the size and the tint of the sun and the moon,
  the cloud height, `lightmapNoise`, `tintVariants`, the shade of each
  side, and samples of the functions `getTimeOfDay`,
  `getBrightnessDependentFogColor`, and `modifyLightmapColor`.
- The result has each biome with its number and its colors (sky, fog,
  water, water fog), its temperature, and its downfall. The grass color
  is 0, because the game reads it from a texture at the start.
- The word `special` gives all 43 dimensions that have their own class
  (`G01` to `G40`, three texts for `G14`, and `LastPage`). All give a
  result with no error. All have sky light.
- The End (number 1) gives an error, because its class needs the world.
- The number in the network protocol is 1 less than the number in the
  server. The hash of "mango" is 1233831991. The client gets 1233831990.
  The file of `/debugdim` has the number of the server in its name.
- The function for the tint of a block (`getExtraTint`) is not sampled.

### A script on the page can change the sky

I ran a script in the page of the browser client, with no change to its
source. The script read the JSON of the mango dimension from our web
server (`/dims/dim-1233831990.json` in the directory `public`). It
replaced three functions of the sky object (`world.skyboxRenderer`):
`calculateCelestialAngle`, `getFogColor`, and `getSkyColor`. It changed
the size and the color of the sun and the moon in the scene, and the
cloud height.

- The screenshot shows the pink fog of the dimension and the sky color of
  its biome. Before, it showed the night sky of the overworld.
- With `world.worldRendererConfig.enableLighting = false`, the client
  shows the blocks fully bright. This is near to the original for a
  dimension with a high ambient light. It is not correct for a dimension
  with a low ambient light.
- The names in the script are internal names of release 3.0.0 of the
  browser client. A different release can change them. `probe/local.sh`
  downloads release 3.0.0 and checks its SHA-256.
- I can not compare the result with the original game. No original
  client ran in this test.

After this test, the script went into the repository as
`layer/page/infinite.js`, with the web hook `layer/web-hook.js`.
`layer/README.md` describes them. Results in the headless Chromium with
`probe/local.sh`:

- The first form of the script changed only the sky function. Then the
  ant dimension had a day sky with stars and dark blocks, because the
  stars and the light of the blocks used the time of the overworld. The
  script now changes the time packets. Then the ant dimension shows its
  fixed noon: no stars, bright blocks, and the sky light level 15.
- The mango dimension shows its fog and its day of 76149 ticks. The web
  hook made the file of a new dimension in 2.8 seconds.
- The text "Loading the dimension ..." shows after a login and after a
  change of dimension.

Not done: the light map, the tint of blocks, the end sky, and the colors
of the biomes (the sky color comes from the biome).

## Fifth test: the disconnect in "sos" on the phone

Date: 2026-11-26. Workflow run: 45881892217, from the branch
`feat/trusting-wright-wg8z8v`. The run had the page script.

On the phone, `/warp sos` ended with the text "Minecraft server closed
the connection". The page did not stop.

- The log of the earlier phone test (run 45861327669, the artifact
  `logs`) has the reason: `kid lost connection: Timed out` in
  `server.log` and `disconnect.timeout` in `viaproxy.log`.
- The server of this snapshot sends a keep-alive packet each 15 seconds.
  It ends the connection if the last packet has no answer.
- A copy of the failure: a script blocks the page of the headless
  Chromium for 40 seconds. The server ends the connection with "Timed
  out".
- The fix is in the plugin for ViaProxy: the proxy answers the
  keep-alive packets. With the fix, a login into "sos" holds, and the
  connection holds through a block of 70 seconds.

The memory is the next limit. The number from `performance.memory` is
only a part of the memory of the page:

| Dimension | `performance.memory` | The page process |
| --------- | -------------------- | ---------------- |
| mango     | 183 MB               | 1649 MB          |
| "sos"     | 800 MB to 2300 MB    | more than 5200 MB |

- For "sos", the work environment stopped the page process three times,
  at 5.2 GB, 6.7 GB, and 6.2 GB. A server view distance of 3 did not
  prevent this.
- The headless Chromium uses a software renderer. A phone with graphics
  hardware can use less memory. No measurement on a phone exists.
- The light step of the page script is not the cause: with the step
  removed, the page process stopped in the same way.
- `probe/start-server.sh` reads `VIEW_DISTANCE` (the default is 6). The
  runner session uses 4. With 3, the client gets 49 chunk columns, not
  169.

## Sixth test: the phone still loses the connection in "sos"

Date: 2026-11-27. Workflow run: 45886500605, with the keep-alive answer
in the plugin.

- The server log of the run no longer has "Timed out". It has
  `kid lost connection: Disconnected`: 83 seconds after a login in the
  overworld, and 32 seconds after a login in "sos". ViaProxy has no
  `SERVER DISCONNECT` line. Thus the keep-alive answer works, and the
  browser side now closes the connection.
- The browser client does not end the connection for a missing
  keep-alive before 240 seconds (`checkTimeoutInterval:24e4` in its
  files). Thus its own time limit is not the cause.
- The cause on the phone is not known. Possible causes: the browser
  stops the page for memory, the graphics context is lost, or an error
  in the client.

Tests in the headless Chromium with a CPU that is 4 times slower
(`Emulation.setCPUThrottlingRate`), login in "sos", server view distance
4:

| Client settings                           | Result                    |
| ----------------------------------------- | ------------------------- |
| usual                                     | page stopped at 6228 MB   |
| `renderDistance:2`                        | page stopped at 6127 MB   |
| and `rendererWorldPerformance:low-energy` | page stopped at 5687 MB   |
| and `clientLighting:false`                | page stopped at 6198 MB   |
| and `rendererMesher:legacy-js`            | page stopped at 6811 MB   |
| `renderDistance:2`, no page script        | page stopped at 6519 MB   |

- No setting of the client changed the result. The server then writes
  `Disconnected`, the same line as in the phone test.
- The page script is not the cause.
- The heaps of the workers are small (20 MB each). A CPU profile of the
  main thread shows 60 of 71 seconds in native browser code, not in
  JavaScript. The headless Chromium uses a software renderer
  (SwiftShader), and this is the probable reason. Also a light dimension
  (library) blocks the main thread for more than 40 seconds here.
- Thus these memory numbers do not prove what occurs on a phone. The
  headless Chromium is not a good model of a phone for a heavy dimension.

To get data from the phone itself, the page script now sends a report
to the web server (`layer/README.md`). The runner session puts the
report on the branch `debug/game` each 30 seconds: `page-log.txt`,
`server-kid.txt`, and `web-log.txt`. The web server runs with `--log`,
thus `web.log` shows which side closes a connection first.

## Seventh test: the memory of the server processes

Date: 2026-12-14. On one computer with `probe/local.sh`, view distance 4,
one test player of release 1.21.4 through ViaProxy.

```sh
SERVER_JAVA_OPTS='-Xms256M -Xmx1G -XX:+UseSerialGC' \
VIA_JAVA_OPTS='-Xmx384M -XX:+UseSerialGC' VIEW_DISTANCE=4 bash probe/local.sh
```

| Time                      | Game server | ViaProxy |
| ------------------------- | ----------- | -------- |
| after the login           | 626 MB      | 506 MB   |
| 60 seconds in "sos"       | 655 MB      | 528 MB   |
| after mango and ant       | 679 MB      | 530 MB   |

- The values are the resident memory of each process.
- The test player saw the blocks of each dimension. The logs have no
  memory error.
- ViaProxy does not start with less than 256 MB ("ViaProxy is not able
  to run with less than 256MB of RAM").
- With the usual options (`-Xmx3G`), the game server used approximately
  1.9 GB in earlier tests. Java uses more memory when it can.
- Not measured: a long session, more than one player, and the web server
  of the browser client (Node.js, approximately 100 to 200 MB). The
  program `layer/dimdump.sh` starts one more Java process for each new
  dimension, for some seconds.
- The CPU of a small machine in a cloud is not tested. The generation of
  a new dimension uses much CPU.

## Eighth test: smaller Java options and the image for Fly.io

Date: 2026-12-14. One test player through 7 dimensions (2 of them new),
view distance 4. `memrun.sh` measured the peak resident memory.

| Options                                                        | Server start | Game server | ViaProxy |
| -------------------------------------------------------------- | ------------ | ----------- | -------- |
| A: `-Xmx1G` and `-Xmx384M`, serial collector                    | 15 s         | 827 MB      | 559 MB   |
| B: A, fast compiler only, small code cache, both                | 55 s         | 627 MB      | 446 MB   |
| C: A, small code cache; ViaProxy as in B with `-Xmx320M`        | 17 s         | 811 MB      | 436 MB   |
| D: C, server `-Xmx768M`                                         | 16 s         | 763 MB      | 448 MB   |

- The fast compiler only (`-XX:TieredStopAtLevel=1`) makes the server
  start 3 times slower. It is good for ViaProxy, not for the server.
- The image uses C. `layer/dimdump.sh` with `-Xmx256M` and the fast
  compiler needs 261 MB, not 588 MB.
- The heap of the game server is most of its memory.

The image (`deploy/Dockerfile`) ran in Docker with a limit of 2 GB:

- The first start (all the downloads) was ready after 60 seconds. It used
  1.2 GB.
- The gate asked for the password and refused a wrong one. After the
  sign-in, the game, the resource pack (the book boxes of the library),
  and the dimension values worked through the gate.
- With `PLAYER_IDLE_TIMEOUT=2`, the server disconnected the player after
  2 minutes ("You have been idle for too long!"). The web server log has
  no connection after this. Thus Fly.io can stop the machine.
- `docker stop` sent the stop signal. The server saved each dimension,
  and the container stopped with the exit code 0.
- The second start used the files on the volume and was ready after 27
  seconds.
- `/warp` works for a player who is not an operator.

No deploy to Fly.io was tested.

## Ninth test: a direct client, with no ViaProxy

The browser client connected directly to the game server with
`version=20w13b`. It stopped at once: "Cannot read properties of
undefined (reading 'version')". The client contains the protocol data of
its release versions only (1.8.8 to 26.1). It converts each version name
to a number, and `20w13b` is not a number.

A direct client needs a build of the client from its source, with:

- the protocol data of 20w13b (`minecraft-data` has it),
- the block table of the server (737 of 747 block states are different
  from release 1.16.1) and the 9 new blocks,
- the chunk format of release 1.15,
- the textures and the models of the snapshot,
- a fix for each place that compares version numbers.

The source of release 3.0.0 can be cloned from this work environment
(`git ls-remote` works), but `codeload.github.com` is refused, and the
first session found that `pnpm install` needs it.

The gain is approximately 450 MB of memory and one program. The answer to
the keep-alive packets is in our plugin for ViaProxy. Without ViaProxy,
this answer must move to a different program (see "Tenth test"). On
Fly.io, the gain does not change the price: the machine needs more than
1 GB without ViaProxy too, and 47 hours of play cost less than $1.

## Tenth test: the game proxy in Elixir

Date: 2026-12-14. `proxy/infinite_proxy.ex` is a WebSocket server in front
of the game server. It runs with beam.com (Erlang/OTP 29, Elixir 1.20).

- The browser client sends the bytes of the game protocol in WebSocket
  binary messages to an address `ws://` or `wss://`, with no other frame.
- The proxy reads the frames of the game protocol. It answers each
  keep-alive packet of the server immediately, and removes the late
  answers of the client. Keep-alive packets are smaller than the
  compression threshold, thus the proxy unpacks only packets of 64 bytes
  or less.
- Packet numbers of protocol 709: keep-alive `0x21` (server) and `0x0f`
  (client); login: `0x01` encryption, `0x02` success, `0x03` compression.
- `proxy/infinite_proxy_test.exs` has 21 unit tests (ExUnit).

`proxy/proxy-test.js`, a client of protocol 709 with the official server:

| Client                                          | Result |
| ----------------------------------------------- | ------ |
| no keep-alive answers, directly over TCP         | "Timed out" after 15 seconds |
| no keep-alive answers, through the proxy, with `/warp mango` | connected after 80 seconds; 6 answers of the proxy; 202 chunks |
| a usual client, through the proxy                | connected; 3 answers of the proxy; 3 late answers removed |

- Through the web server: `/mc` goes to the proxy behind the password
  gate. With no cookie, the gate refuses the WebSocket.
- The memory of the proxy: approximately 65 MB, and approximately 20 MB
  for the helper processes of beam.com. ViaProxy used approximately
  440 MB.

## Eleventh test: the direct client (protocol 709)

Date: 2026-12-14.

Protocol 709 and protocol 578 (release 1.15.2) in minecraft-data:

- 12 packets of the server have a new number (from
  `scoreboard_display_objective` to `scoreboard_score`, and
  `spawn_position`).
- `login success` has the player id in a new form.
- `update_jigsaw_block`, `particleData`, `tags`, and the recipe format
  changed.
- The rest is the same, also the chunk format.

minecraft-data 3.117.0 has `20w13b` with the tables of release 1.16.1, and
its data version (2521) turns off the feature `dimensionIsAnInt` (it ends
at 1.15.2). `client/make-mcdata.js` adds the version `1.15.9`: protocol
709, the tables of the data report, the major version 1.15, and the data
version of 1.15.2 (`client/README.md`).

- The data report has 747 blocks and 15897 block states. In this
  snapshot, the order of the block states is not the order of the block
  registry: stone has the block number 1 and the state number 2747.
- The client builds from its source in 25 to 40 seconds.
  `codeload.github.com` is refused in this work environment; git gets the
  13 GitHub dependencies, and a local server gives them to pnpm.

The first connections, through the game proxy:

- The client sent its handshake and its login start two times on one
  WebSocket. The second handshake became an empty packet `0x00` in the
  login state, and the server ended the connection ("readerIndex(1) +
  length(1) exceeds writerIndex(1)"). The proxy now removes the second
  login start. A test client of minecraft-protocol has a similar fault
  with a custom stream: it sends "connect" before its handshake code
  listens.
- After this fix, the client joined the overworld. The screenshot shows
  correct stone, granite, dirt, grass, water, and seagrass.
- Mango: the fog of the dimension, and the light from the page script.
  It rained (the snapshot has one weather for all the dimensions).
- Library: the book boxes have their textures. The resource pack now also
  has the special blocks with their own names (`layer/make-pack.js`).
- Ant: the floor is correct. The ant was not near the spawn; a test
  client through ViaProxy did not find it either.
- One time, the server ended a connection at once: "Index 7 out of bounds
  for length 3" (a field with 3 values got 7). Six more connections had
  no problem. The cause is not known.
- The page script reads the dimension number from the packets of
  protocol 709, and stops the day with a negative time, as the 1.15 format
  does.

The image with the direct client (`deploy/Dockerfile`), in Docker with
2 GB of memory:

- The image builds in 99 seconds and is approximately 1.65 GB.
- After the start, the container uses 646 MB (with ViaProxy: 1.2 GB):
  game server 520 MB, web server 56 MB, game proxy 51 MB.
- Through the gate, the client signed in, played, and went to the mango
  dimension. The proxy answered 6 keep-alive packets.
- The stop signal saved the worlds, and the exit code was 0.

## Twelfth test: the colors of the generated biomes

Date: 2026-12-14. The direct client, the game proxy, and no ViaProxy.

The colors in the values of a dimension:

- Without the color maps, the game gives the color 0 for the grass and
  the leaves of each biome with no fixed color. `DimDump` now loads
  `colormap/grass.png` and `colormap/foliage.png` of the client file.
- Plains then has grass `91bd59` and leaves `77ab2f`, the colors of the
  game. The generated biomes of "sos" have, for example, grass `84b783`,
  leaves `65a464`, and water `6744fc`.
- The fog of the game is, for each color part and each level of
  brightness, black + (white - black) * (fog color of the biome). This is
  exact (error 0) for 690 samples of 46 dimensions, also the 43 special
  ones.

Where the renderer loses the colors:

- The renderer finds the color of a block by the name of its biome. The
  name comes from the biome number in the world of the mesher worker,
  which keeps 32-bit numbers. Only the input of the WASM step keeps 8
  bits, and the WASM step does not make colors.
- The tables of colors are fixed: one comes from the tints file of
  release 1.16.2 at build time, and the palette of the shader cubes is
  made one time on the main thread.
- The workers of the renderer come prebuilt in the npm package.
  `client/build.sh` now builds them from the source of the renderer
  (v0.1.145) with `client/renderer-patches/infinite-biomes.patch`.

A test in the dimension "hello" (biome `_generated:283576459`: grass
`89c146`, leaves `6cb018`, water `5c3e96`, sky `69b7ff`). Commands put a
row of grass blocks, a row of oak leaves, and water at fixed places:

- The screenshot of the new client shows purple water and the greens of
  the biome. The client from before showed blue water and the greens of
  plains. The average colors of the same parts of the screenshots (with
  the light and the textures):

  | Part   | Before   | After    |
  | ------ | -------- | -------- |
  | grass  | `5e7a3c` | `587d30` |
  | leaves | `3e5e3b` | `3e5724` |
  | water  | `2f55a0` | `42306c` |
- Both mesher workers had the 4 generated biomes of the dimension.

The kicks at the join:

- The client sent the event "connect" itself for a WebSocket, and
  minecraft-protocol also sends it (`process.nextTick`). Two handshakes
  and two logins ran on one connection. The proxy removed the second
  login start, but the server still ended some joins with random values:
  "Index 7 out of bounds for length 3", "Index 5 out of bounds for length
  3", "The received encoded string buffer length is longer than maximum
  allowed (116 > 64)". This occurred at about 3 of 20 joins.
- `client/patches/websocket-connect.patch` removes the second "connect".
  Then 10 of 10 joins worked, and the proxy removed only the keep-alive
  answers.

## Thirteenth test: "sos" on the phone with the direct client

Date: 2026-12-14. Workflow run 49359796698 (play.yml). The phone: Android,
8 GB, PowerVR graphics, Chrome 158.

The report of the page:

- The join and the overworld: ready after approximately 13 seconds, 246
  sections.
- `/warp sos` at 18:30:45. 81 seconds later the dimension was not ready:
  338 sections, 1256 MB of JavaScript memory (200 MB before), pauses of
  up to 2.9 seconds, and no report for 29 seconds.
- The page went to the background at 18:32:06. The server did not end the
  connection before; the proxy answered 8 keep-alive packets. The
  container used 804 MB.

Three causes of the long load, found after the test:

1. The renderer patch sent each block of a generated biome to the usual
   geometry, not only the blocks with a colored face. In a generated
   dimension, all blocks then left the shader cubes, which use less
   memory. Now only a block with a colored face leaves them.
2. The values of a new dimension come only after the web hook makes the
   file: 26 seconds in a test here, while the game server made the new
   dimension. Before, the page script then built all the chunks again.
   Now the workers mark the sections that used a color too early, and the
   page script builds only these again: 32 sections in that test.
3. A test with the headless browser in a new dimension ended with "Timed
   out", although the proxy answered 7 keep-alive packets. The proxy
   noticed the end 13 seconds after the server. One process of the proxy
   read the server and wrote to the browser; a write to a slow browser
   blocked it, and the next keep-alive waited. The test
   `InfiniteProxy.SlowPlayerTest` (a player with a receive buffer of 1 KB
   that reads nothing, and 12 MB from the server) showed it: no answer.
   Now a second process writes to the browser, and the test passes. The
   connection ends if more than 64 MB wait for the browser.

With the three changes, the same test in a new dimension (headless
Chromium, software graphics): ready after 7.0 seconds with 492 sections.
Before the changes: 160.6 seconds for 423 sections. The connection stayed;
the proxy answered 5 keep-alive packets. The values of the dimension came
7.6 seconds after the change of the world. A test on the phone is open.

## Fourteenth test: "sos" is slow to load and to move in

A test on a phone: "sos" loaded, but in more than 7 seconds, and it was
slow to move around. The report of the phone (Android, 8 GB, PowerVR,
Chrome 158):

- The overworld was ready after 10.3 seconds, with 228 sections. The
  phone built approximately 23 sections each second.
- After `/warp sos`, the values of the dimension came after 10.8
  seconds. Only 2 sections were built again for the colors.
- "sos" was not ready after 92 seconds. The phone built 352 sections,
  approximately 4 each second.
- The heap of the page went from 400 MB to 1300 MB. Most pauses were
  shorter than 0.4 seconds, one was 3.3 seconds.

The cause is the dimension. In an area of 80 x 80 blocks of "sos" there
are 209 000 oak slabs, 239 000 warped wart blocks, 20 000 warped fences,
20 000 glass panes, and 23 500 flower pots. These blocks have many faces
that the renderer can not remove. Tests with the headless browser
(software graphics):

| Settings | Ready after | Sections | Triangles | Heap |
| --- | --- | --- | --- | --- |
| Render distance 3 (usual) | 71.2 s | 720 | 11.5 million | 1.8 GB |
| Maximum performance (4 workers) | page stopped at 6 GB | | | |
| Render distance 2 | 39.4 s and 40.5 s | 375 | 6.0 million | 1.0 to 1.2 GB |
| Render distance 3, the new rule | 31 s | 375 | 6.0 million | 1.3 GB |

More workers make more geometry at the same time and use too much
memory. The renderer has a culling graph of the sections, but it must
build all sections first.

The changes in the page script:

1. (Changed later, see the fifteenth test.) 12 seconds after a change of the world, if the world is not ready
   and the client builds fewer than 10 sections each second, the script
   sets the render distance to 2. The report has the event `distance`.
   At the next change of the world, the script sets the old distance
   again. In the overworld, the phone builds 23 sections each second,
   thus the distance stays.
2. The script turns on `autoLowerRenderDistance` of the renderer. If a
   frame takes more than 25 ms on average, the renderer hides the far
   sections. It shows them again when a frame takes less than 18 ms.
3. The beat of the report has the frames each second (`fps`).

In the test with the new rule, the rule set the distance to 2 after 12
seconds (6.4 sections each second), and "sos" was ready after 31
seconds. The original game uses the graphics card for this work, and a
budget tablet does not have this power. A test on the phone is open.

## Fifteenth test: a shorter start and a faster warp

The report of a session on a PC (2026-12-15, GeForce GTX 1060, 4 cores)
and of the phone showed where the time goes. The changes and the
measurements of 2026-12-24:

| What | Before | After |
| --- | --- | --- |
| Play session: from the first step to "ready", with the cache | 100 s | 22 s |
| Play session: the same, without the client in the cache | 170 to 270 s | 102 s |
| From "Run workflow" to "ready" | approximately 110 s | 39 to 50 s |
| Clicks from the link to the world | 1, and a form | 0 |
| The page until the player is in the world | not measured | 3 to 5 s |
| Values of a new dimension (sky, fog, biome colors) | 3.9 to 10 s | 0.2 to 0.6 s |
| "sos" in the headless browser, until it is ready | 42 s (distance 3) | 26 s |

1. **The start.** The parts of the start ran one after the other, and the
   workflow built and loaded an image of 1.6 GB. Now the parts run at the
   same time, and the session takes the client (28 MB) and the proxy
   (15 MB) from the cache.
2. **The click.** The web server gives the client the configuration
   without `allowAutoConnect`, thus the client showed its form also with
   `autoConnect=1`. Now `layer/page/config.json` has the value.
3. **The values of a dimension.** Each new dimension started a Java
   program. Now one program stays. Its files are the same as before,
   except for internal names of Java classes, which also change between
   two runs of the old program.
4. **The render distance.** The old rule also lowered the distance on the
   PC with 160 frames each second. The cause of the slow load there was
   the server: it makes approximately 10 columns of a new dimension each
   second. The new rule uses only the work of the client: the sections
   that wait, and the time that is left for them.

The memory options of the game server do not change the time of a warp. A
mean of five new dimensions was equal with 1 GB and the serial collector
and with 3 GB and G1. The generator needs the processor. The dimension
"library" is the slowest: 49 columns after 18 seconds.

A plain http address (not localhost) makes the client slower. In the
headless browser, the overworld was ready after 10 to 15 seconds with a
secure address (5 runs), and was not ready after 16 to 20 seconds with a
plain address (4 runs). With the same network path and a name that the
browser treats as secure, the time was as with localhost. Thus a server
at home needs an https address.

In 20 joins through the tunnel, 19 were in the world after 4 to 6 seconds.
One join stopped before the connection and showed no error; the cause is
not known. Now the page loads again if its start makes no progress for 30
seconds, not more than 3 times. In a local test, one request got no
answer (three different files), and the player was in the world after 37
seconds. The report has the event `reload` with the text of the screen.

Not tested: the new distance rule on a phone, and the setup for a
computer at home with Tailscale.

## Sixteenth test: the faces of heavy dimensions

The headless browser (software graphics, 4 cores, 2 workers) counted the
faces that are not full cubes, at a render distance of 3:

| Dimension | Faces | Most of them |
| --- | --- | --- |
| "sos" | 3 529 000 | oak slabs 32%, potted poppies 22%, potted mushrooms 18%, pink glass panes 7% |
| "library" | 1 368 000 | book boxes 57%, oak slabs 21%, ladders 14% |

Each face used 232 bytes on the graphics chip and approximately 250 bytes
in the memory, thus "sos" needed approximately 1.4 GB (with a distance of
2, half of it). The buffer became larger in small steps, and each step
copied and uploaded all the faces again. This explains the crash and the
slow movement on the phone.

The changes are in `client/README.md`, "A heavy dimension". The results:

| What | Before | After |
| --- | --- | --- |
| Work of the workers for "sos", the same columns | 25.1 s | 5.8 s |
| Work of the workers for "library" | 47.6 s | 10.2 s |
| Work of the workers for the overworld | 6.4 s | 2.1 s |
| `/warp sos` until it is ready | 17 to 31 s (the distance went down to 2) | 10 to 13 s (distance 3) |
| `/warp library` until it is ready | 13 to 26 s | 8 to 10 s |
| Memory of the page and the graphics process in "sos" | 2690 MB (distance 2) | 1450 MB (distance 3) |
| The same in "library" | 2330 MB | 1210 MB |
| Frames each second in "library", three views | 14.8, 9.6, 14.0 | 16.8, 10.8, 15.2 |

The blocks look the same:

- The workers of the old and the new code made the same values: 0
  differences in approximately 60 million numbers, in five dimensions.
- Pictures of the old and the new client at the same places in "library",
  "sos", "skygrid", and the overworld differ only where something moves
  (clouds, magma, plants in the wind, messages). In "library", no other
  pixel is different.

One form did not help: one instance for each face was slower than before
in "library" (8 frames each second), because each instance has only 4
corners. One list of indices for all the faces is faster.

**Ghost blocks.** If the player left "sos" while it was still loading, 12
to 24 sections of "sos" stayed in the overworld. The worker finished the
old sections when the page already had the new column at the same place.
If the new section was only air, nothing replaced the old one. Now the page
counts how often it removed each column, the worker sends this number
with each result, and the page drops the old results. After the change:
0 old sections in 3 tests.

Not tested: the frame rate on a phone or a tablet.

## Tools for a test without the server

- `probe/record.js` records the packets of the official server.
- `probe/replay.js` is a server that replays the record. ViaProxy and
  the browser client can connect to it on a computer that can not get
  the files of Mojang.

## How to run the test again

Start a play session (`deploy/README.md`, "A play session on a GitHub
runner"). The session accepts the Minecraft EULA for the server
(`eula=true`). A GitHub runner is only for tests. For regular play, the
server must run on a different computer.
