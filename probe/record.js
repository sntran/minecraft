// Record the packets that the server sends in the play state.
// The format of the file: for each packet, the time in milliseconds
// (4 bytes), the length (4 bytes), and the bytes of the packet.
// Usage: node probe/record.js <file> [seconds] [name]
const fs = require('fs')
const mc = require('minecraft-protocol')

const file = process.argv[2]
const seconds = Number(process.argv[3] || 90)
const username = process.argv[4] || 'kid'
const out = fs.createWriteStream(file)
const start = Date.now()
let count = 0
let bytes = 0

const client = mc.createClient({ host: '127.0.0.1', port: 25565, username, version: '20w13b', auth: 'offline' })

client.on('raw', (buffer, meta) => {
  if (meta.state !== 'play') return
  const head = Buffer.alloc(8)
  head.writeUInt32BE(Date.now() - start, 0)
  head.writeUInt32BE(buffer.length, 4)
  out.write(head)
  out.write(buffer)
  count++
  bytes += buffer.length
})
client.on('packet', (data, meta) => {
  if (meta.name === 'position') client.write('teleport_confirm', { teleportId: data.teleportId })
  if (meta.name === 'login' || meta.name === 'respawn') console.log(`${meta.name}: dimension ${data.dimension} at ${Date.now() - start} ms`)
})
client.on('error', (err) => console.log('error: ' + String(err.message).slice(0, 300)))
client.on('end', (reason) => console.log('end: ' + reason))

setTimeout(() => {
  out.end(() => {
    console.log(`packets: ${count}, bytes: ${bytes}`)
    process.exit(0)
  })
}, seconds * 1000)
