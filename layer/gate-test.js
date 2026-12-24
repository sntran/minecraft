// Tests for layer/gate.js. Usage: node layer/gate-test.js
// The test starts a small web server with the gate and sends requests to it.
const assert = require('assert')
const fs = require('fs')
const os = require('os')
const path = require('path')
const http = require('http')
const net = require('net')

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gate-'))
process.env.GATE_PASSWORD = 'correct horse'
process.env.READY_FILE = path.join(dir, 'ready')
const gate = require('./gate.js')

const server = http.createServer((req, res) => {
  res.writeHead(200, { 'content-type': 'text/plain' })
  res.end('inner ' + req.url)
})
server.on('upgrade', (req, socket) => {
  socket.end('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\n')
})

function request (method, url, headers, body) {
  return new Promise((resolve, reject) => {
    const req = http.request({ port: server.address().port, method, path: url, headers }, (res) => {
      let text = ''
      res.on('data', (part) => { text += part })
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, text }))
    })
    req.on('error', reject)
    req.end(body)
  })
}

function upgrade (cookie) {
  return new Promise((resolve, reject) => {
    const socket = net.connect(server.address().port, '127.0.0.1', () => {
      socket.write(`GET /socket HTTP/1.1\r\nHost: x\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n${cookie ? `Cookie: ${cookie}\r\n` : ''}\r\n`)
    })
    let text = ''
    socket.on('data', (part) => { text += part })
    socket.on('close', () => resolve(text.split('\r\n')[0]))
    socket.on('error', reject)
  })
}

const page = { accept: 'text/html' }
const form = (password, next) => new URLSearchParams({ password, next }).toString()
const formHeaders = { 'content-type': 'application/x-www-form-urlencoded' }

async function main () {
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  let r

  r = await request('GET', '/?ip=x', page)
  assert.strictEqual(r.status, 302, 'a page with no cookie goes to the gate')
  assert.strictEqual(r.headers.location, '/gate?next=' + encodeURIComponent('/?ip=x'))

  r = await request('GET', '/pack.zip', {})
  assert.strictEqual(r.status, 401, 'a file with no cookie is refused')

  r = await request('GET', '/state', {})
  assert.deepStrictEqual(JSON.parse(r.text), { ready: false, password: true }, 'the state needs no cookie')
  assert.strictEqual(r.headers['access-control-allow-origin'], '*')

  r = await request('GET', '/gate?next=/x', page)
  assert.strictEqual(r.status, 200)
  assert.match(r.text, /type="password"/)
  assert.match(r.text, /value="\/x"/)

  r = await request('POST', '/gate', formHeaders, form('wrong', '/'))
  assert.strictEqual(r.status, 401, 'a wrong password is refused')
  assert.strictEqual(r.headers['set-cookie'], undefined)

  r = await request('POST', '/gate', { ...formHeaders, 'x-forwarded-proto': 'https' }, form('correct horse', '//evil.example/'))
  assert.strictEqual(r.status, 303, 'the right password is accepted')
  assert.strictEqual(r.headers.location, '/', 'a target on a different site becomes /')
  const setCookie = r.headers['set-cookie'][0]
  assert.match(setCookie, /HttpOnly/)
  assert.match(setCookie, /Secure/)
  const cookie = setCookie.split(';')[0]

  r = await request('GET', '/pack.zip', { cookie })
  assert.strictEqual(r.status, 200, 'a file with the cookie goes to the web server')
  assert.strictEqual(r.text, 'inner /pack.zip')

  r = await request('GET', '/', { ...page, cookie })
  assert.strictEqual(r.status, 503, 'before the game is ready, the page says that it starts')
  fs.writeFileSync(process.env.READY_FILE, '')
  r = await request('GET', '/', { ...page, cookie })
  assert.strictEqual(r.status, 200, 'after the game is ready, the page comes from the web server')
  assert.strictEqual(JSON.parse((await request('GET', '/state', {})).text).ready, true)

  assert.strictEqual(await upgrade(''), 'HTTP/1.1 401 Unauthorized', 'a WebSocket with no cookie is refused')
  assert.strictEqual(await upgrade(cookie), 'HTTP/1.1 101 Switching Protocols', 'a WebSocket with the cookie is accepted')

  const [expiry, signature] = cookie.split('=')[1].split('.')
  assert.strictEqual(gate.validCookie(`infinite_gate=${Number(expiry) + 1}.${signature}`), false, 'a changed cookie is refused')
  assert.strictEqual(gate.validCookie('infinite_gate=1.' + signature), false, 'an old cookie is refused')
  assert.strictEqual(gate.safeTarget('/\\evil.example'), '/')

  for (let i = 0; i < 5; i++) await request('POST', '/gate', formHeaders, form('wrong', '/'))
  r = await request('POST', '/gate', formHeaders, form('correct horse', '/'))
  assert.strictEqual(r.status, 429, 'after 5 wrong passwords, also the right one waits')

  server.close()
  fs.rmSync(dir, { recursive: true, force: true })
  console.log('gate: all tests passed')
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
