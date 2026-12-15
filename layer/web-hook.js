// Load this file before the web server of the browser client (node -r).
// It adds three addresses to the web server:
//   /dims/dim-<number>.json   the values of a dimension of 20w14infinite
//   /infinite-log             the report of the page script (POST)
//   /mc                       a WebSocket to the game proxy
//                             (proxy/infinite_proxy.ex, on the port
//                             GAME_PROXY_PORT, the default is 25567)
// If the file of a dimension does not exist, the hook runs layer/dimdump.sh
// to make it. The first request for a dimension takes some seconds, because
// a Java program starts. The directory is DIMS_DIR, or run/dims.
// The report goes to the file PAGE_LOG, or run/logs/page.log: one line for
// each message, with the time of the server.
const http = require('http')
const fs = require('fs')
const path = require('path')
const { execFile } = require('child_process')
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
// Only one Java program runs at a time.
let last = Promise.resolve()

function make (number) {
  return new Promise((resolve, reject) => {
    execFile('bash', [path.join(root, 'layer', 'dimdump.sh'), dims, String(number)], { timeout: 180000 }, (err) => {
      err ? reject(err) : resolve()
    })
  })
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
    const job = last.then(() => make(number)).then(() => {
      if (!current(file)) throw new Error('The file was not made.')
      return file
    })
    last = job.catch(() => {})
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
