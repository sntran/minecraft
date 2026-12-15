// Connect to the translating proxy as a client of a modern release.
// Count the blocks near the player again and again.
// Usage: node probe/via-probe.js [seconds] [name]
const mineflayer = require('mineflayer')
const seconds = Number(process.argv[2] || 60)
const username = process.argv[3] || 'via'
const version = process.env.MC_VERSION || '1.21.4'

const bot = mineflayer.createBot({
  host: '127.0.0.1',
  port: Number(process.env.MC_PORT || 25566),
  username,
  version,
  auth: 'offline'
})

function census () {
  if (!bot.entity) return
  const seen = {}
  const p = bot.entity.position.floored()
  for (let dx = -8; dx <= 8; dx += 2) {
    for (let dy = -6; dy <= 6; dy += 2) {
      for (let dz = -8; dz <= 8; dz += 2) {
        const block = bot.blockAt(p.offset(dx, dy, dz))
        const name = block ? block.name : 'not loaded'
        seen[name] = (seen[name] || 0) + 1
      }
    }
  }
  const top = Object.entries(seen).sort((a, b) => b[1] - a[1]).slice(0, 8).map(([n, c]) => `${n}=${c}`)
  console.log(`census: dimension=${bot.game.dimension} position=${p.x},${p.y},${p.z} ${top.join(' ')}`)
}

bot.once('login', () => console.log(`login: version=${bot.version} dimension=${bot.game.dimension}`))
bot.on('spawn', () => console.log(`spawn: dimension=${bot.game.dimension}`))
bot.on('kicked', (reason) => console.log('kicked: ' + JSON.stringify(reason).slice(0, 400)))
bot.on('error', (err) => console.log('error: ' + String(err.message).slice(0, 400)))
bot.on('end', (reason) => console.log('end: ' + reason))
setInterval(census, 5000)
setTimeout(() => { console.log('done'); process.exit(0) }, seconds * 1000)
