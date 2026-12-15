// A server that replays a record of the official server (probe/record.js).
// It lets a client connect when the official server is not available.
// Usage: [PACK_URL=...] node probe/replay.js <file> [port] [skip-to-ms] [speed]
const fs = require('fs')
const mc = require('minecraft-protocol')

const file = process.argv[2]
const port = Number(process.argv[3] || 25565)
const skipTo = Number(process.argv[4] || 0)
const speed = Number(process.argv[5] || 1)

const data = fs.readFileSync(file)
const records = []
for (let at = 0; at + 8 <= data.length;) {
  const time = data.readUInt32BE(at)
  const length = data.readUInt32BE(at + 4)
  records.push({ time, buffer: data.subarray(at + 8, at + 8 + length) })
  at += 8 + length
}
console.log(`replay: ${records.length} packets, ${Math.round(records[records.length - 1].time / 1000)} seconds`)

// With skip-to-ms, the replay sends the first packets of the session (the
// packets before the first chunk) and then continues at that time. Thus the
// client goes directly to a later dimension.
function packetId (buffer) {
  let value = 0
  for (let i = 0; i < 5; i++) {
    value |= (buffer[i] & 0x7f) << (7 * i)
    if ((buffer[i] & 0x80) === 0) break
  }
  return value
}
const ids = require('minecraft-data')('20w13b').protocol.play.toClient.types.packet[1][0].type[1].mappings
const chunkId = Number(Object.keys(ids).find((id) => ids[id] === 'map_chunk'))
let sequence = records
if (skipTo > 0) {
  const head = records.slice(0, records.findIndex((r) => packetId(r.buffer) === chunkId))
  const tail = records.filter((r) => r.time >= skipTo)
  sequence = head.map((r) => ({ time: skipTo, buffer: r.buffer })).concat(tail)
  console.log(`replay: ${head.length} first packets, then ${tail.length} packets from ${skipTo} ms`)
}

const server = mc.createServer({
  'online-mode': false,
  host: '127.0.0.1',
  port,
  version: '20w13b',
  keepAlive: false,
  maxPlayers: 4
})

server.on('playerJoin', (client) => {
  console.log(`replay: ${client.username} joined`)
  let index = 0
  let closed = false
  const start = Date.now()
  // For a test of a resource pack: PACK_URL is the address of the pack.
  let pack = process.env.PACK_URL
  client.on('end', () => { closed = true; console.log(`replay: ${client.username} left at packet ${index}`) })
  client.on('error', () => { closed = true })
  const step = () => {
    if (closed) return
    const now = (Date.now() - start) * speed + skipTo
    let sent = 0
    while (index < sequence.length && (sequence[index].time <= now) && sent < 400) {
      client.writeRaw(sequence[index].buffer)
      index++
      sent++
      if (pack && index === 1) {
        client.write('resource_pack_send', { url: pack, hash: '' })
        pack = undefined
      }
    }
    if (index < sequence.length) setTimeout(step, sent === 400 ? 1 : 20)
    else console.log('replay: the end of the record')
  }
  step()
})
server.on('error', (err) => console.log('replay error: ' + err.message))
server.on('listening', () => console.log(`replay: ready on port ${port}`))
