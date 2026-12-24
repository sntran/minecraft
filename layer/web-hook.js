// Load this file before the web server of the browser client (node -r).
// It changes the short address of the site to the address that joins the
// game: / becomes /?ip=...&autoConnect=1. With /?name=anna, the name of the
// player is anna; without it, the name is kid.
// It adds three addresses to the web server:
//   /dims/dim-<number>.json   the values of a dimension of 20w14infinite
//   /infinite-log             the report of the page script (POST)
//   /mc                       a WebSocket to the game proxy
//                             (proxy/infinite_proxy.ex, on the port
//                             GAME_PROXY_PORT, the default is 25567)
// If the file of a dimension does not exist, layer/dimdump.sh makes it. The
// hook starts this Java program one time, when the file READY_FILE exists,
// and keeps it. Then a new dimension takes approximately 0.1 seconds, and
// not 4 seconds. The directory is DIMS_DIR, or run/dims.
// The report goes to the file PAGE_LOG, or run/logs/page.log: one line for
// each message, with the time of the server.
const http = require('http')
const fs = require('fs')
const path = require('path')
const { spawn } = require('child_process')
const readline = require('readline')
const net = require('net')

const root = path.join(__dirname, '..')
const dims = process.env.DIMS_DIR || path.join(root, 'run', 'dims')
const address = /^\/dims\/dim-(-?\d{1,10})\.json$/
const gameProxyPort = Number(process.env.GAME_PROXY_PORT || 25567)
const pageLog = process.env.PAGE_LOG || path.join(root, 'run', 'logs', 'page.log')
const pageLogLimit = 8 * 1024 * 1024
let pageLogSize = 0

// Write one message of a page to the report file. The file has a size limit.
function logPage (req, res) {
  let body = ''
  req.on('data', (part) => {
    if (body.length < 2000) body += part
  })
  req.on('end', () => {
    const line = `${new Date().toISOString().slice(11, 19)} ${body.slice(0, 2000).replace(/[\r\n]+/g, ' ')}\n`
    if (pageLogSize < pageLogLimit) {
      pageLogSize += line.length
      fs.appendFile(pageLog, line, () => {})
    }
    res.writeHead(204)
    res.end()
  })
}

const waiting = new Map()
let tool = null // The Java program, with the requests that wait for it.

function startTool () {
  if (tool) return tool
  const child = spawn('bash', [path.join(root, 'layer', 'dimdump.sh'), dims, '-'], { stdio: ['pipe', 'pipe', 'ignore'] })
  const current = tool = { child, jobs: new Map() }
  // The program writes "<number> -> <file>" or "<number> -> error: <text>".
  readline.createInterface({ input: child.stdout }).on('line', (line) => {
    const match = /^(-?\d+) -> (.*)$/.exec(line)
    const job = match && current.jobs.get(match[1])
    if (!job) return
    current.jobs.delete(match[1])
    match[2].startsWith('error') ? job.reject(new Error(match[2])) : job.resolve()
  })
  const end = () => {
    if (tool === current) tool = null
    for (const job of current.jobs.values()) job.reject(new Error('The program for the dimensions stopped.'))
    current.jobs.clear()
  }
  child.on('error', end)
  child.on('exit', end)
  child.stdin.on('error', () => {})
  return current
}

function make (number) {
  return new Promise((resolve, reject) => {
    const { child, jobs } = startTool()
    const timer = setTimeout(() => {
      reject(new Error('The program for the dimensions does not answer.'))
      child.kill()
    }, 60000)
    const done = (end) => (value) => { clearTimeout(timer); end(value) }
    jobs.set(String(number), { resolve: done(resolve), reject: done(reject) })
    child.stdin.write(number + '\n')
  })
}

// The program starts when the game is ready, thus the first player does not
// wait for it.
const readyFile = process.env.READY_FILE || ''
if (readyFile) {
  const timer = setInterval(() => {
    if (!fs.existsSync(readyFile)) return
    clearInterval(timer)
    startTool()
  }, 1000)
  timer.unref()
}

// The format of layer/dimdump/DimDump.java. A file of an older format is
// made again.
const format = 2

function current (file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8')).format === format
  } catch (err) {
    return false
  }
}

function dimension (number) {
  const file = path.join(dims, `dim-${number}.json`)
  if (current(file)) return Promise.resolve(file)
  if (!waiting.has(number)) {
    const job = make(number).then(() => {
      if (!current(file)) throw new Error('The file was not made.')
      return file
    })
    waiting.set(number, job)
    job.then(() => waiting.delete(number), () => waiting.delete(number))
  }
  return waiting.get(number)
}

// Send the WebSocket request to the game proxy, and then copy the bytes in
// the two directions. The game proxy answers the WebSocket handshake.
function forwardGame (req, socket, head) {
  const lines = [`GET ${req.url} HTTP/1.1`]
  for (let i = 0; i < req.rawHeaders.length; i += 2) lines.push(`${req.rawHeaders[i]}: ${req.rawHeaders[i + 1]}`)
  const proxy = net.connect(gameProxyPort, '127.0.0.1', () => {
    proxy.write(lines.join('\r\n') + '\r\n\r\n')
    if (head && head.length) proxy.write(head)
    socket.pipe(proxy).pipe(socket)
  })
  proxy.setNoDelay(true)
  socket.setNoDelay(true)
  proxy.on('error', () => socket.destroy())
  socket.on('error', () => proxy.destroy())
  proxy.on('close', () => socket.destroy())
  socket.on('close', () => proxy.destroy())
}

// The address that joins the game, for the short address of the site.
function gameAddress (req) {
  const [address, query] = String(req.url).split('?')
  const given = new URLSearchParams(query || '')
  if (address !== '/' || [...given.keys()].some((key) => key !== 'name')) return null
  const name = /^\w{3,16}$/.test(given.get('name') || '') ? given.get('name') : 'kid'
  const secure = req.headers['x-forwarded-proto'] === 'https'
  const game = `${secure ? 'wss' : 'ws'}://${req.headers.host}/mc`
  return `/?ip=${encodeURIComponent(game)}&version=1.15.9&username=${name}&autoConnect=1&setting=serverResourcePacks:%22always%22`
}

const createServer = http.createServer
http.createServer = function (...args) {
  const server = createServer.apply(this, args)
  const emit = server.emit
  server.emit = function (event, req, res) {
    if (event === 'upgrade' && String(req.url).split('?')[0] === '/mc') {
      forwardGame(req, res, arguments[2])
      return true
    }
    const url = event === 'request' ? String(req.url).split('?')[0] : ''
    if (url === '/infinite-log' && req.method === 'POST') {
      logPage(req, res)
      return true
    }
    const target = event === 'request' && req.method === 'GET' ? gameAddress(req) : null
    if (target) {
      res.writeHead(302, { location: target, 'cache-control': 'no-store' })
      res.end()
      return true
    }
    const match = address.exec(url)
    if (!match) return emit.apply(this, arguments)
    dimension(Number(match[1])).then((file) => {
      res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-cache' })
      fs.createReadStream(file).pipe(res)
    }, (err) => {
      console.error(`dims: the dimension ${match[1]} has no values: ${err.message}`)
      res.writeHead(500, { 'content-type': 'text/plain' })
      res.end('The values of the dimension are not available.\n')
    })
    return true
  }
  return server
}
