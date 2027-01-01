const crypto = require('crypto')
const fs = require('fs')
const path = require('path')
const knexFactory = require('knex')
const knexfile = require('./knexfile')
const { createApp } = require('./src/app')
const { schedulePurge } = require('./src/purge')

/** DSSM_SECRET if set; otherwise a random secret kept in db/secret.key across restarts. */
function loadSecret () {
  if (process.env.DSSM_SECRET) {
    if (process.env.DSSM_SECRET.length < 32) {
      console.warn('Warning: DSSM_SECRET is shorter than 32 characters; use a long random value.')
    }
    return process.env.DSSM_SECRET
  }
  const file = path.join(__dirname, 'db', 'secret.key')
  if (fs.existsSync(file)) return fs.readFileSync(file, 'utf8').trim()
  const secret = crypto.randomBytes(48).toString('hex')
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, secret, { mode: 0o600 })
  return secret
}

async function main () {
  const env = process.env.NODE_ENV || 'development'
  const config = knexfile[env]
  if (config.connection.filename !== ':memory:') {
    fs.mkdirSync(path.dirname(config.connection.filename), { recursive: true })
  }
  const knex = knexFactory(config)
  await knex.migrate.latest()

  // Set DSSM_TRUST_PROXY=1 only when DSSM sits behind a reverse proxy (see readme),
  // or anyone could fake their IP address to dodge the sign-in limits.
  const trustProxy = process.env.DSSM_TRUST_PROXY === '1'
  const app = createApp({ knex, secret: loadSecret(), trustProxy })
  const port = Number(process.env.PORT) || 3030
  await app.listen(port)
  schedulePurge(knex)
  console.log(`DSSM is running at http://localhost:${port}`)
}

main().catch(error => {
  console.error(error)
  process.exit(1)
})
