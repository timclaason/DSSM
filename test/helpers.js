// Shared test setup: a real server on a random port, backed by in-memory SQLite.
const knexFactory = require('knex')
const knexfile = require('../knexfile')
const { createApp } = require('../src/app')

const PASSWORD = 'correct horse battery'

const person = name => ({
  Username: name,
  FirstName: name[0].toUpperCase() + name.slice(1),
  LastName: 'Tester',
  Email: `${name}@example.com`,
  Password: PASSWORD
})

/** Start a fresh site. Options pass through to createApp (trustProxy, limits). */
async function startTestServer (options = {}) {
  const knex = knexFactory(knexfile.test)
  await knex.migrate.latest()
  const app = createApp({ knex, secret: 'test-secret-that-is-long-enough-for-hs256', ...options })
  const server = await app.listen(0)
  const base = `http://localhost:${server.address().port}`

  async function request (method, path, body, token, headers = {}) {
    const res = await fetch(base + path, {
      method,
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...headers
      },
      body: body === undefined ? undefined : JSON.stringify(body)
    })
    const text = await res.text()
    let parsed = null
    try { parsed = text ? JSON.parse(text) : null } catch { parsed = text }
    return { status: res.status, body: parsed, headers: res.headers }
  }

  async function close () {
    await new Promise(resolve => server.close(resolve))
    await knex.destroy()
  }

  return { app, knex, base, request, close }
}

module.exports = { startTestServer, person, PASSWORD }
