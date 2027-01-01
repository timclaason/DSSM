// Security hardening: sign-in limits, sessions, password resets, headers, errors.
// This server trusts X-Forwarded-For, so each test can act from its own IP address.
const { test, before, after } = require('node:test')
const assert = require('node:assert/strict')
const { startTestServer, person, PASSWORD } = require('./helpers')

let site
let adminToken
let nextIp = 1

/** A fresh IP address per caller, so one test's attempts don't count against another's. */
const freshIp = () => ({ 'X-Forwarded-For': `198.51.100.${nextIp++}` })

const api = (...args) => site.request(...args)
const login = (email, password, ip = freshIp()) =>
  api('POST', '/authentication', { strategy: 'local', Email: email, Password: password }, undefined, ip)

async function register (name) {
  const res = await api('POST', '/users', person(name), undefined, freshIp())
  assert.equal(res.status, 201, JSON.stringify(res.body))
  const auth = await login(`${name}@example.com`, PASSWORD)
  assert.equal(auth.status, 201, JSON.stringify(auth.body))
  return { id: res.body.SystemUserId, token: auth.body.accessToken }
}

before(async () => {
  site = await startTestServer({
    trustProxy: true,
    limits: {
      loginFailuresPerEmail: { max: 3, windowMs: 60000 },
      loginFailuresPerIp: { max: 5, windowMs: 60000 },
      signupsPerIp: { max: 2, windowMs: 60000 }
    }
  })
  const setup = await api('POST', '/setup', { SiteName: 'Secure Site', Admin: person('admin') })
  assert.equal(setup.status, 201)
  adminToken = (await login('admin@example.com', PASSWORD)).body.accessToken
})

after(() => site.close())

test('security headers are sent on pages and API responses', async () => {
  for (const path of ['/', '/setup']) {
    const res = await api('GET', path)
    assert.match(res.headers.get('content-security-policy'), /default-src 'self'/)
    assert.match(res.headers.get('content-security-policy'), /frame-ancestors 'none'/)
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff')
    assert.equal(res.headers.get('x-frame-options'), 'DENY')
    assert.equal(res.headers.get('referrer-policy'), 'same-origin')
    assert.equal(res.headers.get('strict-transport-security'), null)
  }
  // Behind an HTTPS proxy, browsers are told to stick to HTTPS.
  const https = await api('GET', '/', undefined, undefined, { 'X-Forwarded-Proto': 'https' })
  assert.match(https.headers.get('strict-transport-security'), /max-age=31536000/)
})

test('repeated wrong passwords lock that account\'s sign-in for a while', async () => {
  await register('locky')
  for (let i = 0; i < 3; i++) {
    assert.equal((await login('locky@example.com', 'wrong password')).status, 401)
  }
  const locked = await login('locky@example.com', PASSWORD)
  assert.equal(locked.status, 429)
  assert.match(locked.body.message, /Too many failed sign-ins for this account/)
  // Case and spacing don't create a way around the lock.
  assert.equal((await login('  LOCKY@example.com ', PASSWORD)).status, 429)
  // Other accounts are unaffected.
  assert.equal((await login('admin@example.com', PASSWORD)).status, 201)
})

test('a successful sign-in resets the count of failures', async () => {
  await register('forgetful')
  const ip = freshIp()
  for (let i = 0; i < 2; i++) await login('forgetful@example.com', 'nope nope', ip)
  assert.equal((await login('forgetful@example.com', PASSWORD, ip)).status, 201)
  for (let i = 0; i < 2; i++) await login('forgetful@example.com', 'nope nope', ip)
  assert.equal((await login('forgetful@example.com', PASSWORD, ip)).status, 201)
})

test('one address guessing across many accounts is stopped too', async () => {
  const ip = freshIp()
  for (let i = 0; i < 5; i++) {
    const res = await login(`nobody${i}@example.com`, 'guess guess', ip)
    assert.equal(res.status, 401)
    // Unknown emails get exactly the same answer as wrong passwords.
    assert.equal(res.body.message, 'Invalid login')
  }
  const blocked = await login('admin@example.com', PASSWORD, ip)
  assert.equal(blocked.status, 429)
  assert.match(blocked.body.message, /from your network/)
  assert.equal((await login('admin@example.com', PASSWORD)).status, 201)
})

test('sign-ups are capped per address', async () => {
  const ip = freshIp()
  assert.equal((await api('POST', '/users', person('spam1'), undefined, ip)).status, 201)
  // A failed sign-up does not use up the allowance.
  assert.equal((await api('POST', '/users', { ...person('spam1'), Username: 'spam1b' }, undefined, ip)).status, 400)
  assert.equal((await api('POST', '/users', person('spam2'), undefined, ip)).status, 201)
  const third = await api('POST', '/users', person('spam3'), undefined, ip)
  assert.equal(third.status, 429)
  assert.match(third.body.message, /Too many new accounts/)
  assert.equal((await api('POST', '/users', person('spam3'), undefined, freshIp())).status, 201)
})

test('changing your password needs the current one and signs out other sessions', async () => {
  const { id, token } = await register('changer')
  const other = (await login('changer@example.com', PASSWORD)).body.accessToken

  const noCurrent = await api('PATCH', `/users/${id}`, { Password: 'a brand new password' }, token)
  assert.equal(noCurrent.status, 400)
  assert.match(noCurrent.body.message, /current password is incorrect/)
  const wrong = await api('PATCH', `/users/${id}`, { Password: 'a brand new password', CurrentPassword: 'not it' }, token)
  assert.equal(wrong.status, 400)

  const ok = await api('PATCH', `/users/${id}`, { Password: 'a brand new password', CurrentPassword: PASSWORD }, token)
  assert.equal(ok.status, 200)
  assert.equal(ok.body.Password, undefined)
  assert.equal(ok.body.TokenVersion, undefined)

  for (const stale of [token, other]) {
    const res = await api('GET', '/feed', undefined, stale)
    assert.equal(res.status, 401)
    assert.match(res.body.message, /session has ended/)
  }
  assert.equal((await login('changer@example.com', PASSWORD)).status, 401)
  const fresh = await login('changer@example.com', 'a brand new password')
  assert.equal(fresh.status, 201)
  assert.equal((await api('GET', '/feed', undefined, fresh.body.accessToken)).status, 200)

  // Editing other fields doesn't end anyone's session.
  await api('PATCH', `/users/${id}`, { Bio: 'still here' }, fresh.body.accessToken)
  assert.equal((await api('GET', '/feed', undefined, fresh.body.accessToken)).status, 200)
})

test('an admin password reset gives a one-time password that must be replaced', async () => {
  const { id, token } = await register('locked_out')

  const denied = await api('POST', '/admin-actions', { SystemUserId: id, Action: 'reset-password' }, token)
  assert.equal(denied.status, 403)

  const reset = await api('POST', '/admin-actions', { SystemUserId: id, Action: 'reset-password' }, adminToken)
  assert.equal(reset.status, 201)
  const temp = reset.body.TemporaryPassword
  assert.match(temp, /^[A-Za-z2-9]{12}$/)
  assert.equal(reset.body.user.MustChangePassword, true)
  assert.equal(reset.body.user.Password, undefined)
  assert.equal(reset.body.user.TokenVersion, undefined)

  // Their old session is gone, and so is their old password.
  assert.equal((await api('GET', '/feed', undefined, token)).status, 401)
  assert.equal((await login('locked_out@example.com', PASSWORD)).status, 401)

  const auth = await login('locked_out@example.com', temp)
  assert.equal(auth.status, 201)
  assert.equal(auth.body.user.MustChangePassword, true)
  const tempToken = auth.body.accessToken

  // Until they pick a new password, they can only look at and fix their own account.
  const blocked = await api('GET', '/feed', undefined, tempToken)
  assert.equal(blocked.status, 403)
  assert.match(blocked.body.message, /Choose a new password/)
  assert.equal((await api('GET', `/users/${id}`, undefined, tempToken)).status, 200)
  assert.equal((await api('PATCH', `/users/${id}`, { Bio: 'hi' }, tempToken)).status, 400)

  // No current password is asked for here: they just proved they have the temporary one.
  const changed = await api('PATCH', `/users/${id}`, { Password: 'my own password now' }, tempToken)
  assert.equal(changed.status, 200)
  assert.equal(changed.body.MustChangePassword, false)

  assert.equal((await login('locked_out@example.com', temp)).status, 401)
  const mine = await login('locked_out@example.com', 'my own password now')
  assert.equal(mine.body.user.MustChangePassword, false)
  assert.equal((await api('GET', '/feed', undefined, mine.body.accessToken)).status, 200)

  const self = await api('POST', '/admin-actions', { SystemUserId: 1, Action: 'reset-password' }, adminToken)
  assert.equal(self.status, 400)
})

test('other people never see whether someone must change their password', async () => {
  const { id } = await register('private_pat')
  const viewer = await register('curious')
  const res = await api('GET', `/users/${id}`, undefined, viewer.token)
  assert.equal(res.body.MustChangePassword, undefined)
  assert.equal(res.body.TokenVersion, undefined)
})

test('unexpected server errors do not leak internal details', async () => {
  site.app.use('explode', { async find () { throw new Error('SQLITE_ERROR: no such column: SecretColumn') } })
  const originalError = console.error
  console.error = () => {}
  try {
    const res = await api('GET', '/explode')
    assert.equal(res.status, 500)
    assert.equal(res.body.message, 'Something went wrong on the server.')
    assert.doesNotMatch(JSON.stringify(res.body), /SecretColumn/)
  } finally {
    console.error = originalError
  }
})

test('oversized request bodies are refused', async () => {
  const res = await api('POST', '/users', { ...person('huge'), Bio: 'x'.repeat(600 * 1024) }, undefined, freshIp())
  assert.equal(res.status, 413)
})
