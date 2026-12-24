# Infinite dimensions in a browser

This repository runs the Minecraft April Fools snapshot 20w14infinite
("Infinite dimensions") with its official server, and lets a browser play
it. A tablet or a phone needs only a browser.

```
browser (minecraft-web-client 3.0.0, built for protocol 709)
  -> web server with the page script and an optional password gate
  -> WebSocket /mc -> game proxy (Elixir, answers the keep-alive packets)
  -> the official 20w14infinite server
```

The repository has no file of Mojang. The scripts download the server
file and the game files from Mojang each time. A license of Minecraft:
Java Edition is necessary. The start accepts the Minecraft EULA for the
server.

## Play

- **A computer at home** (for regular play): `deploy/compose.yml`. See
  `deploy/README.md`, "A computer at home".
- **A play session on a GitHub runner** (for tests): Actions, "play",
  "Run workflow". The game is ready after approximately 40 seconds. The
  link is on the page Deployments ("play"), and the start page
  `docs/index.html` finds it. See `deploy/README.md`.
- **Fly.io**: `fly.toml` and `deploy/README.md`.

## The parts

| Directory | What it has |
| --- | --- |
| `client/` | The build of the browser client for protocol 709, with patches for the blocks and the biome colors of the snapshot |
| `layer/` | The page script (sky, fog, biome colors, reports), the web hook, the password gate, the resource pack, and the tool that reads the values of each dimension |
| `proxy/` | The game proxy and its tests |
| `deploy/` | The image, the start program, the play session, and the setup for a computer at home |
| `docs/` | The start page, which finds the play session that runs |
| `probe/` | The start scripts of the chain, and tools to record and replay the packets of the server |

`FINDINGS.md` has the results of the tests.
