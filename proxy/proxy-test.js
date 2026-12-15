// A test of proxy/infinite_proxy.ex with the official server.
// A client of protocol 709 connects through the WebSocket of the proxy, or
// directly over TCP. With --frozen, it does not answer the keep-alive
// packets, like a browser that is busy.
// With --block S, the client blocks its own event loop for S seconds, 10
// seconds after the login, and then it reads nothing, like a browser that
// builds a large dimension. Then the bytes of the server wait in the proxy.
// Usage: node proxy/proxy-test.js <ws://host:port/mc | tcp> <name> <seconds> [--frozen] [--block S]
// Results of 2026-12-14 are in FINDINGS.md, "Tenth test".
const { Duplex } = require('stream')
const mc = require('minecraft-protocol')
const [target, username, seconds, ...flags] = process.argv.slice(2)
const frozen = flags.includes('--frozen')
const block = flags.includes('--block') ? Number(flags[flags.indexOf('--block') + 1]) : 0
const start = Date.now()
const t = () => ((Date.now() - start) / 1000).toFixed(0) + 's'

function websocketStream (url) {
  // COOKIE: a cookie of layer/gate.js, for a test through the password gate.
  const ws = new WebSocket(url, process.env.COOKIE ? { headers: { cookie: process.env.COOKIE } } : undefined)
  ws.binaryType = 'arraybuffer'
  const stream = new Duplex({
    read () {},
    write (chunk, encoding, callback) { ws.send(chunk); callback() }
  })
  ws.addEventListener('message', (event) => stream.push(Buffer.from(event.data)))
  ws.addEventListener('close', () => stream.push(null))
  return new Promise((resolve) => {
    ws.addEventListener('open', () => resolve(stream))
    ws.addEventListener('error', () => {
      console.log('the WebSocket was refused or closed')
      process.exit(0)
    })
  })
}

async function main () {
  const options = { username, version: '20w13b', auth: 'offline', keepAlive: !frozen }
  if (target === 'tcp') Object.assign(options, { host: '127.0.0.1', port: 25565 })
  else {
    // minecraft-protocol sends "connect" for a custom stream before its
    // handshake code listens, with an offline login. Send it one step later.
    const stream = await websocketStream(target)
    options.connect = (client) => {
      client.setSocket(stream)
      setImmediate(() => client.emit('connect'))
    }
  }
  const client = mc.createClient(options)
  let keepAlives = 0
  let chunks = 0
  client.on('packet', (data, meta) => {
    if (meta.name === 'keep_alive') keepAlives++
    if (meta.name === 'map_chunk') chunks++
    if (meta.name === 'position') client.write('teleport_confirm', { teleportId: data.teleportId })
    if (meta.name === 'respawn') console.log(`${t()} respawn dimension=${data.dimension}`)
  })
  client.on('login', () => {
    console.log(`${t()} login`)
    if (block > 0) {
      setTimeout(() => {
        console.log(`${t()} the event loop stops for ${block} seconds`)
        const until = Date.now() + block * 1000
        while (Date.now() < until) {}
        console.log(`${t()} the event loop runs again`)
      }, 10000)
    }
  })
  client.on('end', (reason) => { console.log(`${t()} end: ${reason}; keep-alives seen ${keepAlives}, chunks ${chunks}`); process.exit(0) })
  client.on('error', (err) => console.log(`${t()} error: ${err.message}`))
  setTimeout(() => {
    console.log(`${t()} still connected; keep-alives seen ${keepAlives}, chunks ${chunks}`)
    process.exit(0)
  }, Number(seconds) * 1000)
}

main()
