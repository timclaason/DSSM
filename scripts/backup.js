// Safe backup of the live database: `npm run backup [destination-folder]`.
//
// Uses SQLite's VACUUM INTO, which writes a consistent copy even while the
// site is running. (Copying the .db3 file directly can catch it mid-write.)

const fs = require('fs')
const path = require('path')
const knexFactory = require('knex')
const knexfile = require('../knexfile')

async function main () {
  const env = process.env.NODE_ENV || 'development'
  const config = knexfile[env]
  const source = config.connection.filename
  if (source === ':memory:' || !fs.existsSync(source)) {
    throw new Error(`No database file found at ${source}. Set NODE_ENV or DSSM_DB to the one to back up.`)
  }

  const folder = path.resolve(process.argv[2] || path.join(__dirname, '..', 'backups'))
  fs.mkdirSync(folder, { recursive: true })
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\..*/, '').replace('T', '-')
  const target = path.join(folder, `dssm-${stamp}.db3`)

  const knex = knexFactory(config)
  try {
    await knex.raw('VACUUM INTO ?', [target])
  } finally {
    await knex.destroy()
  }
  console.log(`Backed up ${source} to ${target}`)
  console.log('Also keep a copy of db/secret.key (or your DSSM_SECRET), or everyone will be signed out after a restore.')
}

main().catch(error => {
  console.error(error.message)
  process.exit(1)
})
