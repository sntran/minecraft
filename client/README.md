# The direct client (protocol 709)

The browser client minecraft-web-client 3.0.0 speaks the protocols of
releases. ViaProxy translated between release 1.21.4 and the snapshot.
This directory builds the client so that it speaks protocol 709, the
protocol of the official 20w14infinite server. Then ViaProxy is not
necessary.

```sh
java -cp server.jar net.minecraft.data.Main --reports --output gen
bash client/build.sh gen/reports out
```

The output has `dist/` and `server.js`, as `self-host.zip` of the
release. `probe/local.sh` uses it with `CLIENT_DIR=out`.

## How

Protocol 709 is the protocol of release 1.15.2 with these differences
(`FINDINGS.md`, "Eleventh test"):

- 12 packets of the server have a new number.
- The login success packet sends the player id in a new form.
- The tables of blocks, items, entities, and biomes are new.

`make-mcdata.js` adds the version `1.15.9` to minecraft-data:

- protocol 709 and the packets of 20w13b,
- the tables of the data report of the server,
- the major version 1.15 and the data version of 1.15.2.

The client compares versions as numbers in many places, thus the name is
a number between 1.15.2 and 1.16. The libraries select the chunk format of
1.15 and the integer dimension, as protocol 709 needs.

`patches/` has the changes to the source of the client:

- `collision-shapes.patch`: the collision shapes of the special blocks and
  of the blocks with names of release 1.15.
- `websocket-connect.patch`: the client sent the event "connect" a second
  time for a WebSocket. Then a second handshake and login ran on the same
  connection, and at the join the server sometimes ended the connection
  with a wrong value in a packet.

## The colors of the generated biomes

Each dimension makes new biomes, with numbers such as 1120533323. They
have their own colors of grass, leaves, water, sky, and fog. The data of
the version can not have them.

- `layer/dimdump/DimDump.java` loads the color maps of grass and leaves
  of the client file, as the game does. Then the values of a dimension
  have the colors of each biome.
- `renderer-patches/infinite-biomes.patch` changes the mesher worker of
  minecraft-renderer 0.1.145. The worker takes the message
  `infiniteBiomes` (the number, the name, and the colors of each
  generated biome). It uses these colors for grass, leaves, and water. A
  block with a colored face (for example grass or leaves) in such a biome
  takes the usual geometry, not the shader cubes, because the shader
  palette is made one time on the main thread. The other blocks keep the
  shader cubes, which use less memory.
- Before the colors come, a generated biome has the name
  `_pending:<number>` in the worker. A section that uses a color of such
  a biome is marked. When the colors come, the worker sends the marked
  sections back (`infiniteBiomesDirty`), and the page script builds only
  them again.
- `build.sh` builds the workers of the renderer with the patches and puts
  them in place of the prebuilt workers. It also puts the changed source
  files of the renderer into the client, because the client compiles the
  part that runs in the page from the source.
- The page script (`layer/page/infinite.js`) sends the message to each
  worker when the values of a dimension arrive, and builds the marked
  sections again. It also takes the sky color and the fog from the biome where the
  player is.

## A heavy dimension

Some dimensions, for example "sos", have many slabs, fences, panes, and
flower pots: millions of faces that are not full cubes ("model faces").
`renderer-patches/model-faces.patch` makes them faster and smaller:

- The worker turns the model of a block state into faces one time, not
  again for each block (`bakedModel.ts`). It reads each cell of a section
  from the world one time (`sectionReader.ts`).
- Each different face (corners, texture, color) goes one time into a table,
  a "template". A face in the world is then 16 bytes: the place, the
  number of the template, the light, and the shade of the corners
  (`modelQuadFormat.ts`). Before, a face used 232 bytes on the graphics
  chip and 250 bytes in the memory.
- The faces are in textures of 4 MB. More faces need one more texture, not
  a copy of all the faces. An empty texture gives its memory back
  (`modelQuadBuffer.ts`).
- The page does not draw the sides of a section that look away from the
  player.
- The faces of glass and water keep the old form, because the page must
  sort them.

`renderer-patches/old-columns.patch` corrects a fault: after a quick change
of the dimension, late results of the workers stayed in the new world as
ghost blocks.

The page script:

- sets the render distance to 2 if, after 8 seconds of work, the client
  needs more than 25 seconds for the sections that wait. A device that
  shows 75 or more frames each second keeps its distance. At the next
  change of the world, the script sets the old distance again.
- turns on `autoLowerRenderDistance` of the renderer, which hides the
  far sections when the frames are slow.

`FINDINGS.md` (fourteenth, fifteenth, and sixteenth test) has the measurements.

## The game proxy

The client connects to `ws://<host>/mc` or `wss://<host>/mc`. The web hook
(`layer/web-hook.js`) sends this WebSocket to the game proxy
(`proxy/infinite_proxy.ex`). The proxy:

- answers the keep-alive packets of the server for the client;
- removes a second login start, which the client sends on a WebSocket.

## Limits

- The legacy mesher (setting `rendererMesher: legacy-js`) does not have
  the colors of the generated biomes.
- The game mixes the colors of the biomes near a block. The client uses
  the color of the biome of the block.
- The client says "This version of Minecraft (1.15.9) has known issues
  like doors interactions or item using." Not tested.
