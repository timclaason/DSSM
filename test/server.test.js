// Starting, health checks and clean shutdown, against a real database file.
const { test, before, after } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('fs')
const os = require('os')
const path = require('path')
const { spawn } = require('child_process')

// knexfile reads DSSM_DB when it is first required, so set it before anything loads it.
const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'dssm-server-test-'))
const dbFile = path.join(folder, 'site.db3')
process.env.DSSM_DB = dbFile
delete process.env.DSSM_SECRET

const knexFactory = require('knex')
const { start } = require('../src/server')
const { startTestServer, person } = require('./helpers')
const { health } = require('../src/health')

const quiet = { info () {}, warn () {}, error () {} }
const json = { 'Content-Type': 'application/json' }

after(() => fs.rmSync(folder, { recursive: true, force: true }))

test('a file-backed site starts, keeps its secret beside the database, and stops cleanly', async () => {
  const dssm = await start({ env: 'development', port: 0, host: '127.0.0.1', log: quiet })
  assert.match(dssm.url, /^http:\/\/127\.0\.0\.1:\d+$/)

  const secretFile = path.join(folder, 'secret.key')
  assert.ok(fs.existsSync(secretFile))
  if (process.platform !== 'win32') assert.equal(fs.statSync(secretFile).mode & 0o777, 0o600)

  const setup = await fetch(`${dssm.url}/setup`, {
    method: 'POST', headers: json, body: JSON.stringify({ SiteName: 'On Disk', Admin: person('admin') })
  })
  assert.equal(setup.status, 201)
  assert.ok(fs.existsSync(`${dbFile}-wal`), 'writes go to the write-ahead log while running')

  await dssm.stop()
  // A clean close folds the log back into the database file and removes it.
  assert.equal(fs.existsSync(`${dbFile}-wal`), false)

  const knex = knexFactory({ client: 'sqlite3', connection: { filename: dbFile }, useNullAsDefault: true })
  const [settings] = await knex('SystemSettings').select('SiteName')
  await knex.destroy()
  assert.equal(settings.SiteName, 'On Disk')

  // The same secret is reused on the next start, so nobody is signed out by a restart.
  const secret = fs.readFileSync(secretFile, 'utf8')
  const again = await start({ env: 'development', port: 0, host: '127.0.0.1', log: quiet })
  assert.equal(fs.readFileSync(secretFile, 'utf8'), secret)
  await again.stop()
})

test('shutdown lets requests in flight finish, then refuses new ones', async () => {
  const dssm = await start({ env: 'development', port: 0, host: '127.0.0.1', log: quiet })
  dssm.app.use('slow', { async find () { await new Promise(resolve => setTimeout(resolve, 300)); return { done: true } } })

  const inFlight = fetch(`${dssm.url}/slow`)
  await new Promise(resolve => setTimeout(resolve, 50))
  const stopped = dssm.stop()
  assert.equal(dssm.stop(), stopped, 'stopping twice is harmless')

  const res = await inFlight
  assert.equal(res.status, 200)
  assert.deepEqual(await res.json(), { done: true })
  await stopped
  await assert.rejects(fetch(`${dssm.url}/health`))
})

test('SIGTERM shuts the real server down cleanly', async () => {
  const child = spawn(process.execPath, ['index.js'], {
    cwd: path.join(__dirname, '..'),
    env: { ...process.env, NODE_ENV: 'development', PORT: '0', HOST: '127.0.0.1' },
    stdio: ['ignore', 'pipe', 'pipe']
  })
  let output = ''
  child.stdout.on('data', chunk => { output += chunk })
  child.stderr.on('data', chunk => { output += chunk })

  const url = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Server did not start:\n${output}`)), 10000)
    child.stdout.on('data', () => {
      const match = output.match(/running at (http:\/\/\S+)/)
      if (match) { clearTimeout(timer); resolve(match[1]) }
    })
  })
  assert.equal((await fetch(`${url}/health`)).status, 200)

  const exited = new Promise(resolve => child.on('exit', code => resolve(code)))
  child.kill('SIGTERM')
  assert.equal(await exited, 0, output)
  assert.match(output, /SIGTERM received; shutting down\.\nStopped cleanly\./)
  assert.equal(fs.existsSync(`${dbFile}-wal`), false)
})

test('/health reports whether the database is reachable', async () => {
  const site = await startTestServer()
  try {
    const ok = await fetch(`${site.base}/health`)
    assert.equal(ok.status, 200)
    assert.deepEqual(await ok.json(), { status: 'ok' })
    assert.equal(ok.headers.get('cache-control'), 'no-store')
    assert.equal((await fetch(`${site.base}/health`, { method: 'POST' })).status, 404)
  } finally {
    await site.close()
  }

  // With a database that fails, the same middleware answers 503.
  const brokenDb = { raw: async () => { throw new Error('disk on fire') } }
  const headers = {}
  const ctx = { path: '/health', method: 'GET', status: 200, set: (k, v) => { headers[k] = v } }
  const realError = console.error
  console.error = () => {}
  try {
    await health(brokenDb)(ctx, async () => assert.fail('should not fall through'))
  } finally {
    console.error = realError
  }
  assert.equal(ctx.status, 503)
  assert.deepEqual(ctx.body, { status: 'unavailable' })
  assert.equal(headers['Cache-Control'], 'no-store')
})
