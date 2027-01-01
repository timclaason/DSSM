// Starting and stopping a DSSM server. index.js calls start() and wires it to
// process signals; tests call it directly.

const crypto = require('crypto')
const fs = require('fs')
const path = require('path')
const knexFactory = require('knex')
const knexfile = require('../knexfile')
const { createApp } = require('./app')
const { schedulePurge } = require('./purge')

/**
 * DSSM_SECRET if set; otherwise a random secret kept in secret.key next to the
 * database, so one folder (or Docker volume) holds everything worth keeping.
 */
function loadSecret (dbFile, log) {
  if (process.env.DSSM_SECRET) {
    if (process.env.DSSM_SECRET.length < 32) {
      log.warn('Warning: DSSM_SECRET is shorter than 32 characters; use a long random value.')
    }
    return process.env.DSSM_SECRET
  }
  const folder = dbFile === ':memory:' ? path.join(__dirname, '..', 'db') : path.dirname(dbFile)
  const file = path.join(folder, 'secret.key')
  if (fs.existsSync(file)) return fs.readFileSync(file, 'utf8').trim()
  const secret = crypto.randomBytes(48).toString('hex')
  fs.mkdirSync(folder, { recursive: true })
  fs.writeFileSync(file, secret, { mode: 0o600 })
  return secret
}

/**
 * Migrate the database and start listening.
 * @returns {Promise<{ app, server, knex, url: string, stop: () => Promise<void> }>}
 */
async function start ({
  env = process.env.NODE_ENV || 'development',
  port = Number(process.env.PORT) || 3030,
  host = process.env.HOST || '0.0.0.0',
  // Set DSSM_TRUST_PROXY=1 only when DSSM sits behind a reverse proxy (see readme),
  // or anyone could fake their IP address to dodge the sign-in limits.
  trustProxy = process.env.DSSM_TRUST_PROXY === '1',
  shutdownTimeoutMs = 10000,
  log = console
} = {}) {
  const config = knexfile[env]
  if (!config) throw new Error(`No database configuration for NODE_ENV=${env}.`)
  const dbFile = config.connection.filename
  if (dbFile !== ':memory:') fs.mkdirSync(path.dirname(dbFile), { recursive: true })

  const knex = knexFactory(config)
  await knex.migrate.latest()

  const app = createApp({ knex, secret: loadSecret(dbFile, log), trustProxy })
  let server
  try {
    server = await app.listen(port, host)
    // Koa's listen returns before the socket is bound; wait so address() is known.
    if (!server.listening) {
      await new Promise((resolve, reject) => {
        server.once('listening', resolve)
        server.once('error', reject)
      })
    }
  } catch (error) {
    await knex.destroy()
    throw error
  }
  const stopPurge = schedulePurge(knex, log)
  const address = server.address()
  const shownHost = ['0.0.0.0', '::'].includes(host) ? 'localhost' : host
  const url = `http://${shownHost}:${address.port}`

  let stopping = null
  /**
   * Stop taking new requests, let the ones in flight finish (up to
   * shutdownTimeoutMs), then close the database. Closing the last SQLite
   * connection folds the write-ahead log back into the main file.
   */
  function stop () {
    if (stopping) return stopping
    stopping = (async () => {
      const purgeDone = stopPurge()
      const closed = new Promise(resolve => server.close(resolve))
      server.closeIdleConnections()
      const timer = setTimeout(() => server.closeAllConnections(), shutdownTimeoutMs)
      await closed
      clearTimeout(timer)
      await purgeDone
      await knex.destroy()
    })()
    return stopping
  }

  return { app, server, knex, url, stop }
}

module.exports = { start, loadSecret }
