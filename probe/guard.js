// Load this file before the proxy of the browser client (node -r).
// It lets the proxy connect only to the runner itself. Without it, a
// person who has the link can use the runner to connect to other hosts.
const net = require('net')
const connect = net.Socket.prototype.connect
const local = ['127.0.0.1', 'localhost', '::1']

net.Socket.prototype.connect = function (...args) {
  let options = args[0]
  if (Array.isArray(options)) options = options[0]
  if (typeof options !== 'object' || options === null) options = { port: args[0], host: args[1] }
  const host = typeof options.host === 'string' ? options.host : '127.0.0.1'
  if (!options.path && !local.includes(host)) {
    process.nextTick(() => this.destroy(new Error(`The proxy does not connect to ${host}.`)))
    return this
  }
  return connect.apply(this, args)
}
