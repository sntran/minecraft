// Connect to the server with the plain network library.
// Count each packet type. Record each error. Keep some packets for analysis.
// Usage: node probe/probe.js [seconds] [name]
const fs = require('fs')
const path = require('path')
const mc = require('minecraft-protocol')

const seconds = Number(process.argv[2] || 60)
const username = process.argv[3] || 'kid'
const version = process.env.MC_VERSION || '20w13b'
const outDir = path.join(__dirname, '..', 'run', 'logs')
fs.mkdirSync(outDir, { recursive: true })

const counts = {}
const errors = []
const events = []
let chunksSaved = 0
let dimensionCount = 0
let blockChanges = 0

function note (text) {
  const line = `${new Date().toISOString()} ${text}`
  events.push(line)
  console.log(line)
}

const client = mc.createClient({
  host: process.env.MC_HOST || '127.0.0.1',
  port: Number(process.env.MC_PORT || 25565),
  username,
  version,
  auth: 'offline'
})

client.on('packet', (data, meta, buffer) => {
  counts[meta.name] = (counts[meta.name] || 0) + 1
  if (meta.name === 'login') note('join: ' + JSON.stringify(data))
  if (meta.name === 'respawn') {
    note('respawn: ' + JSON.stringify(data))
    // Keep some chunks from each dimension.
    dimensionCount++
    chunksSaved = 0
  }
  if ((meta.name === 'block_change' || meta.name === 'tile_entity_data') && blockChanges++ < 40) {
    note(meta.name + ': ' + JSON.stringify(data).slice(0, 300))
  }
  if (meta.name === 'position') {
    note(`position: ${data.x.toFixed(1)} ${data.y.toFixed(1)} ${data.z.toFixed(1)}`)
    client.write('teleport_confirm', { teleportId: data.teleportId })
  }
  if (meta.name === 'chat') note('chat: ' + String(data.message).slice(0, 300))
  if (meta.name === 'kick_disconnect' || meta.name === 'disconnect') note('kick: ' + JSON.stringify(data))
  if (meta.name === 'map_chunk' && chunksSaved < 6) {
    const file = path.join(outDir, `chunk-${username}-d${dimensionCount}-${chunksSaved++}.json`)
    fs.writeFileSync(file, JSON.stringify({
      x: data.x,
      z: data.z,
      groundUp: data.groundUp,
      bitMap: data.bitMap,
      biomes: data.biomes ? Array.from(data.biomes).slice(0, 64) : null,
      biomeCount: data.biomes ? data.biomes.length : 0,
      dataLength: data.chunkData.length,
      chunkData: data.chunkData.toString('base64'),
      blockEntities: data.blockEntities
    }))
  }
})

client.on('error', (err) => {
  errors.push(String(err && err.stack ? err.stack : err).slice(0, 600))
  note('error: ' + String(err && err.message ? err.message : err).slice(0, 300))
})
client.on('end', (reason) => note('end: ' + reason))
client.on('state', (state) => note('state: ' + state))

function finish () {
  const summary = { version, username, seconds, counts, errors, events }
  fs.writeFileSync(path.join(outDir, `probe-${username}.json`), JSON.stringify(summary, null, 2))
  console.log('packet counts: ' + JSON.stringify(counts))
  console.log('error count: ' + errors.length)
  process.exit(0)
}
setTimeout(finish, seconds * 1000)
