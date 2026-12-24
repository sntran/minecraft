// Load this file before the web server of the browser client (node -r),
// after the other hooks, so that it sees each request first.
//
// It lets only a person who knows the password use the web server:
// - GET /gate shows a password form. POST /gate checks the password and
//   sets a cookie for one year.
// - A page request with no valid cookie goes to /gate. Other requests and
//   WebSocket connections with no valid cookie get the status 401.
// - GET /state says if the game is ready and if a password is necessary. It
//   needs no cookie, and each site can read it: the page docs/index.html
//   uses it.
// - Until the file READY_FILE exists, a page request with a valid cookie
//   gets a page that says that the game starts, and loads again after
//   3 seconds.
//
// Settings: GATE_PASSWORD (with no value, each person can open the site,
// and the hook writes a warning), READY_FILE (optional).
const http = require('http')
const fs = require('fs')
const crypto = require('crypto')

const password = process.env.GATE_PASSWORD || ''
const readyFile = process.env.READY_FILE || ''
const cookieName = 'infinite_gate'
const yearSeconds = 365 * 24 * 3600
// The key of the cookie comes from the password. A new password makes the
// old cookies invalid.
const key = crypto.createHash('sha256').update('infinite-gate\0' + password).digest()
const failures = new Map()

function sign (expiry) {
  return crypto.createHmac('sha256', key).update(String(expiry)).digest('base64url')
}

function makeCookie () {
  const expiry = Math.floor(Date.now() / 1000) + yearSeconds
  return `${expiry}.${sign(expiry)}`
}

function equal (a, b) {
  const x = Buffer.from(String(a))
  const y = Buffer.from(String(b))
  return x.length === y.length && crypto.timingSafeEqual(x, y)
}

function validCookie (header) {
  const part = String(header || '').split(/;\s*/).find((item) => item.startsWith(cookieName + '='))
  if (!part) return false
  const [expiry, signature] = part.slice(cookieName.length + 1).split('.')
  if (!/^\d{1,12}$/.test(expiry || '') || Number(expiry) < Date.now() / 1000) return false
  return equal(signature, sign(expiry))
}

function rightPassword (given) {
  const a = crypto.createHash('sha256').update(String(given)).digest()
  const b = crypto.createHash('sha256').update(password).digest()
  return crypto.timingSafeEqual(a, b)
}

// Only a path on this site, not an address of a different site.
function safeTarget (target) {
  return typeof target === 'string' && /^\/(?![\/\\])/.test(target) ? target : '/'
}

function clientAddress (req) {
  // Fly.io and the quick tunnel of Cloudflare give the address of the
  // player in a header. Without them, all players have the address of the
  // proxy.
  return String(req.headers['fly-client-ip'] || req.headers['cf-connecting-ip'] || req.socket.remoteAddress || '')
}

// Not more than 5 wrong passwords from one address in 10 minutes.
function blocked (address) {
  const now = Date.now()
  const list = (failures.get(address) || []).filter((time) => now - time < 600000)
  failures.set(address, list)
  return list.length >= 5
}

function escapeHtml (text) {
  return String(text).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)
}

function page (res, status, title, body, extraHead) {
  res.writeHead(status, {
    'content-type': 'text/html; charset=utf-8',
    'cache-control': 'no-store',
    'x-frame-options': 'DENY'
  })
  res.end(`<!doctype html><html><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">${extraHead || ''}
<title>${escapeHtml(title)}</title>
<style>body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;
background:#1d1f21;color:#eee;font:18px system-ui,sans-serif}main{width:min(90vw,360px);text-align:center}
input,button{box-sizing:border-box;width:100%;font-size:18px;padding:12px;margin-top:12px;border-radius:6px;border:0}
button{background:#4caf50;color:#fff}p.error{color:#ff8a80}</style></head>
<body><main>${body}</main></body></html>`)
}

function showForm (res, target, message, status) {
  page(res, status || 200, 'Sign in', `<h1>Infinite dimensions</h1>
${message ? `<p class="error">${escapeHtml(message)}</p>` : ''}
<form method="post" action="/gate">
<input type="hidden" name="next" value="${escapeHtml(safeTarget(target))}">
<input type="password" name="password" autocomplete="current-password" placeholder="Password" autofocus required>
<button type="submit">Play</button></form>`)
}

function checkForm (req, res) {
  const address = clientAddress(req)
  let body = ''
  req.on('data', (part) => {
    if (body.length < 4096) body += part
  })
  req.on('end', () => {
    const form = new URLSearchParams(body.slice(0, 4096))
    const target = safeTarget(form.get('next'))
    if (!password) {
      res.writeHead(303, { location: target, 'cache-control': 'no-store' })
      return res.end()
    }
    if (blocked(address)) return showForm(res, target, 'Too many wrong passwords. Wait 10 minutes.', 429)
    if (!rightPassword(form.get('password') || '')) {
      failures.get(address).push(Date.now())
      return showForm(res, target, 'The password is not correct.', 401)
    }
    const secure = req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : ''
    res.writeHead(303, {
      location: target,
      'set-cookie': `${cookieName}=${makeCookie()}; Max-Age=${yearSeconds}; Path=/; HttpOnly; SameSite=Lax${secure}`,
      'cache-control': 'no-store'
    })
    res.end()
  })
}

function wantsPage (req) {
  return req.method === 'GET' && /text\/html/.test(String(req.headers.accept || ''))
}

function handle (req, res) {
  const url = String(req.url)
  const path = url.split('?')[0]
  if (path === '/state') {
    res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store', 'access-control-allow-origin': '*' })
    res.end(JSON.stringify({ ready: !readyFile || fs.existsSync(readyFile), password: Boolean(password) }))
    return true
  }
  if (path === '/gate') {
    if (req.method === 'POST' || !password) checkForm(req, res)
    else showForm(res, new URLSearchParams(url.split('?')[1] || '').get('next'))
    return true
  }
  if (password && !validCookie(req.headers.cookie)) {
    if (wantsPage(req)) {
      res.writeHead(302, { location: '/gate?next=' + encodeURIComponent(safeTarget(url)), 'cache-control': 'no-store' })
      res.end()
    } else {
      res.writeHead(401, { 'content-type': 'text/plain', 'cache-control': 'no-store' })
      res.end('Sign in first.\n')
    }
    return true
  }
  if (readyFile && !fs.existsSync(readyFile) && wantsPage(req) && path === '/') {
    page(res, 503, 'The game starts', `<h1>The game starts</h1>
<p>Wait a minute. This page loads again by itself.</p>`, '<meta http-equiv="refresh" content="3">')
    return true
  }
  return false
}

if (!password) {
  console.warn('gate: GATE_PASSWORD has no value. The web server is open to each person.')
}
if (password || readyFile) {
  const createServer = http.createServer
  http.createServer = function (...args) {
    const server = createServer.apply(this, args)
    const emit = server.emit
    server.emit = function (event, req, resOrSocket) {
      if (event === 'request' && handle(req, resOrSocket)) return true
      if (event === 'upgrade' && password && !validCookie(req.headers.cookie)) {
        resOrSocket.end('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\nContent-Length: 0\r\n\r\n')
        resOrSocket.destroy()
        return true
      }
      return emit.apply(this, arguments)
    }
    return server
  }
}

module.exports = { validCookie, makeCookie, safeTarget, rightPassword }
