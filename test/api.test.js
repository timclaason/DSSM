// End-to-end tests: a real server on a random port, backed by in-memory SQLite.
const { test, before, after } = require('node:test')
const assert = require('node:assert/strict')
const knexFactory = require('knex')
const knexfile = require('../knexfile')
const { createApp } = require('../src/app')
const { purgeExpiredStatements } = require('../src/purge')

let knex, server, base
const tokens = {}
const ids = {}

async function api (method, path, body, token) {
  const res = await fetch(base + path, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {})
    },
    body: body === undefined ? undefined : JSON.stringify(body)
  })
  const text = await res.text()
  return { status: res.status, body: text ? JSON.parse(text) : null }
}

const person = name => ({
  Username: name,
  FirstName: name[0].toUpperCase() + name.slice(1),
  LastName: 'Tester',
  Email: `${name}@example.com`,
  Password: 'correct horse battery'
})

async function login (name, password = 'correct horse battery') {
  return api('POST', '/authentication', { strategy: 'local', Email: `${name}@example.com`, Password: password })
}

async function register (name) {
  const res = await api('POST', '/users', person(name))
  assert.equal(res.status, 201, JSON.stringify(res.body))
  ids[name] = res.body.SystemUserId
  const auth = await login(name)
  assert.equal(auth.status, 201, JSON.stringify(auth.body))
  tokens[name] = auth.body.accessToken
  return res.body
}

const post = (name, Statement, ReplyToStatementId) =>
  api('POST', '/statements', { Statement, ...(ReplyToStatementId ? { ReplyToStatementId } : {}) }, tokens[name])

before(async () => {
  knex = knexFactory(knexfile.test)
  await knex.migrate.latest()
  const app = createApp({ knex, secret: 'test-secret-that-is-long-enough-for-hs256' })
  server = await app.listen(0)
  base = `http://localhost:${server.address().port}`
})

after(async () => {
  await new Promise(resolve => server.close(resolve))
  await knex.destroy()
})

test('a fresh site asks to be set up and refuses sign-ups until it is', async () => {
  const setup = await api('GET', '/setup')
  assert.equal(setup.status, 200)
  assert.equal(setup.body.IsSetup, false)

  const early = await api('POST', '/users', person('early'))
  assert.equal(early.status, 400)
  assert.match(early.body.message, /not been set up/)
})

test('setup validates the admin account before saving anything', async () => {
  const bad = await api('POST', '/setup', { SiteName: 'Oops', Admin: { ...person('admin'), Password: 'short' } })
  assert.equal(bad.status, 400)
  assert.equal((await api('GET', '/setup')).body.IsSetup, false)
})

test('setup creates the site and its first administrator, once', async () => {
  const res = await api('POST', '/setup', {
    SiteName: 'Corner Cafe',
    SiteTagline: 'Regulars only',
    MaxCharactersPerStatement: 140,
    Admin: person('admin')
  })
  assert.equal(res.status, 201, JSON.stringify(res.body))
  assert.equal(res.body.settings.SiteName, 'Corner Cafe')
  assert.equal(res.body.settings.MaxPostsPerDay, 50)
  assert.equal(res.body.user.IsAdmin, true)
  assert.equal(res.body.user.Password, undefined)

  const again = await api('POST', '/setup', { SiteName: 'Hijack', Admin: person('mallory') })
  assert.equal(again.status, 403)

  const settings = await api('GET', '/settings')
  assert.equal(settings.body.SiteName, 'Corner Cafe')

  const auth = await login('admin')
  assert.equal(auth.status, 201)
  tokens.admin = auth.body.accessToken
  ids.admin = auth.body.user.SystemUserId
})

test('registration and sign-in', async () => {
  await register('alice')
  await register('bob')
  await register('carol')

  const dupe = await api('POST', '/users', { ...person('alice'), Username: 'alice2' })
  assert.equal(dupe.status, 400)
  assert.match(dupe.body.message, /already registered/)

  const sneaky = await api('POST', '/users', { ...person('dave'), IsAdmin: true })
  assert.equal(sneaky.status, 400)

  assert.equal((await login('alice', 'wrong password')).status, 401)
  assert.equal((await api('GET', '/feed')).status, 401)
})

test('user records never expose passwords, and other people\'s emails stay private', async () => {
  const me = await api('GET', `/users/${ids.alice}`, undefined, tokens.alice)
  assert.equal(me.body.Email, 'alice@example.com')
  assert.equal(me.body.Password, undefined)

  const other = await api('GET', `/users/${ids.alice}`, undefined, tokens.bob)
  assert.equal(other.body.Email, undefined)
  assert.equal(other.body.Password, undefined)
  assert.equal(other.body.Status, 'Active')

  const search = await api('GET', '/users?q=ali', undefined, tokens.bob)
  assert.deepEqual(search.body.data.map(u => u.Username), ['alice'])
  assert.ok(search.body.data.every(u => u.Password === undefined && u.Email === undefined))

  // Filtering on private columns is ignored rather than leaking anything.
  const probe = await api('GET', '/users?Email=alice@example.com&Password[$like]=%25', undefined, tokens.bob)
  assert.equal(probe.status, 200)
  assert.ok(probe.body.data.length > 1)
})

test('people can edit only their own profile', async () => {
  const ok = await api('PATCH', `/users/${ids.alice}`, { Bio: 'Coffee first.' }, tokens.alice)
  assert.equal(ok.status, 200)
  assert.equal(ok.body.Bio, 'Coffee first.')

  assert.equal((await api('PATCH', `/users/${ids.alice}`, { Bio: 'hacked' }, tokens.bob)).status, 403)
  assert.equal((await api('PATCH', `/users/${ids.alice}`, { IsAdmin: true }, tokens.alice)).status, 400)
  assert.equal((await api('DELETE', `/users/${ids.alice}`, undefined, tokens.alice)).status, 405)
})

test('posting respects the character limit', async () => {
  const long = await post('alice', 'x'.repeat(141))
  assert.equal(long.status, 400)
  assert.match(long.body.message, /140 characters/)

  const blank = await post('alice', '   ')
  assert.equal(blank.status, 400)

  const res = await post('alice', 'Hello, Corner Cafe!')
  assert.equal(res.status, 201)
  assert.equal(res.body.Nature, 'OriginalPost')
  assert.equal(res.body.statement.author.Username, 'alice')
  ids.hello = res.body.statement.UserStatementId
})

test('the feed follows connections and recency', async () => {
  let feed = await api('GET', '/feed', undefined, tokens.bob)
  assert.equal(feed.body.data.length, 0)

  const everyone = await api('GET', '/feed?scope=everyone', undefined, tokens.bob)
  assert.equal(everyone.body.data[0].statement.Statement, 'Hello, Corner Cafe!')

  const friend = await api('POST', '/connections', { SystemUserId: ids.alice, Nature: 'Friend' }, tokens.bob)
  assert.equal(friend.status, 201)
  assert.equal(friend.body.Nature, 'Friend')

  await post('alice', 'Second post')
  feed = await api('GET', '/feed', undefined, tokens.bob)
  assert.deepEqual(feed.body.data.map(p => p.statement.Statement), ['Second post', 'Hello, Corner Cafe!'])

  const page = await api('GET', '/feed?limit=1', undefined, tokens.bob)
  assert.equal(page.body.data.length, 1)
  const next = await api('GET', `/feed?limit=1&before=${page.body.nextBefore}`, undefined, tokens.bob)
  assert.equal(next.body.data[0].statement.Statement, 'Hello, Corner Cafe!')

  const profile = await api('GET', `/users/${ids.alice}`, undefined, tokens.bob)
  assert.equal(profile.body.Connection.Nature, 'Friend')

  const incoming = await api('GET', '/connections?direction=incoming', undefined, tokens.alice)
  assert.deepEqual(incoming.body.map(c => c.user.Username), ['bob'])
})

test('replies are flattened onto the thread root but remember whom they answer', async () => {
  const r1 = await post('bob', 'Welcome!', ids.hello)
  assert.equal(r1.status, 201)
  assert.equal(r1.body.Nature, 'Reply')
  const r2 = await post('alice', 'Thanks Bob', r1.body.statement.UserStatementId)
  assert.equal(r2.body.statement.OriginalStatementId, ids.hello)
  assert.equal(r2.body.statement.ReplyToUsername, 'bob')

  const thread = await api('GET', `/statements/${r2.body.statement.UserStatementId}`, undefined, tokens.carol)
  assert.equal(thread.body.statement.UserStatementId, ids.hello)
  assert.equal(thread.body.statement.ReplyCount, 2)
  assert.deepEqual(thread.body.replies.map(r => r.Statement), ['Welcome!', 'Thanks Bob'])

  // Replies do not clutter the main feed.
  const feed = await api('GET', '/feed?scope=everyone', undefined, tokens.carol)
  assert.ok(feed.body.data.every(p => p.Nature !== 'Reply'))
})

test('reactions: one per person, changeable, removable', async () => {
  let res = await api('POST', '/reactions', { UserStatementId: ids.hello, Reaction: 'Like' }, tokens.bob)
  assert.equal(res.status, 201)
  assert.deepEqual(res.body.Reactions, { Like: 1 })
  res = await api('POST', '/reactions', { UserStatementId: ids.hello, Reaction: 'Love' }, tokens.bob)
  assert.deepEqual(res.body.Reactions, { Love: 1 })
  assert.equal(res.body.MyReaction, 'Love')
  await api('POST', '/reactions', { UserStatementId: ids.hello, Reaction: 'Like' }, tokens.carol)
  res = await api('DELETE', `/reactions/${ids.hello}`, undefined, tokens.bob)
  assert.deepEqual(res.body.Reactions, { Like: 1 })
  assert.equal(res.body.MyReaction, null)

  const bogus = await api('POST', '/reactions', { UserStatementId: ids.hello, Reaction: 'Meh' }, tokens.bob)
  assert.equal(bogus.status, 400)
})

test('sharing puts a statement in the sharer\'s followers\' feeds', async () => {
  await api('POST', '/connections', { SystemUserId: ids.bob, Nature: 'Acquaintance' }, tokens.carol)
  const share = await api('POST', '/shares', { UserStatementId: ids.hello }, tokens.bob)
  assert.equal(share.status, 201)
  assert.equal(share.body.Nature, 'Share')
  assert.equal(share.body.statement.ShareCount, 1)

  assert.equal((await api('POST', '/shares', { UserStatementId: ids.hello }, tokens.bob)).status, 400)

  let feed = await api('GET', '/feed', undefined, tokens.carol)
  assert.equal(feed.body.data[0].Nature, 'Share')
  assert.equal(feed.body.data[0].poster.Username, 'bob')
  assert.equal(feed.body.data[0].statement.author.Username, 'alice')

  await api('DELETE', `/shares/${share.body.UserPostId}`, undefined, tokens.bob)
  feed = await api('GET', '/feed', undefined, tokens.carol)
  assert.equal(feed.body.data.length, 0)
})

test('deleting a statement removes it from feeds; only the author or an admin may', async () => {
  const p = await post('alice', 'Regrettable')
  const id = p.body.statement.UserStatementId
  assert.equal((await api('DELETE', `/statements/${id}`, undefined, tokens.bob)).status, 403)
  const del = await api('DELETE', `/statements/${id}`, undefined, tokens.alice)
  assert.equal(del.status, 200)
  assert.equal(del.body.IsDeleted, true)
  assert.equal(del.body.Statement, null)

  const feed = await api('GET', '/feed?scope=everyone', undefined, tokens.bob)
  assert.ok(feed.body.data.every(x => x.statement.UserStatementId !== id))
  assert.equal((await post('bob', 'Reply to the void', id)).status, 404)
})

test('muting hides someone; blocking also stops them interacting', async () => {
  await post('carol', 'Carol was here')
  const mute = await api('POST', '/connections', { SystemUserId: ids.carol, Nature: 'Mute' }, tokens.alice)
  assert.equal(mute.status, 201)
  let feed = await api('GET', '/feed?scope=everyone', undefined, tokens.alice)
  assert.ok(feed.body.data.every(p => p.poster.Username !== 'carol'))
  await api('DELETE', `/connections/${mute.body.ConnectionId}`, undefined, tokens.alice)

  const block = await api('POST', '/connections', { SystemUserId: ids.bob, Nature: 'Block' }, tokens.alice)
  assert.equal(block.status, 201)

  assert.equal((await post('bob', 'Still here?', ids.hello)).status, 403)
  assert.equal((await api('POST', '/reactions', { UserStatementId: ids.hello, Reaction: 'Angry' }, tokens.bob)).status, 403)
  assert.equal((await api('GET', `/users/${ids.alice}`, undefined, tokens.bob)).status, 404)
  assert.equal((await api('GET', `/statements/${ids.hello}`, undefined, tokens.bob)).status, 404)
  feed = await api('GET', '/feed?scope=everyone', undefined, tokens.bob)
  assert.ok(feed.body.data.every(p => p.statement.author.Username !== 'alice'))

  // Bob's existing friendship cannot be renewed while he is blocked, and nobody learns who blocked them.
  assert.equal((await api('POST', '/connections', { SystemUserId: ids.alice, Nature: 'Friend' }, tokens.bob)).status, 403)
  const incoming = await api('GET', '/connections?direction=incoming', undefined, tokens.bob)
  assert.ok(incoming.body.every(c => c.Nature !== 'Block'))

  await api('DELETE', `/connections/${block.body.ConnectionId}`, undefined, tokens.alice)
})

test('administrators change site rules; daily limits apply', async () => {
  assert.equal((await api('PATCH', '/settings', { MaxPostsPerDay: 1 }, tokens.alice)).status, 403)
  const patched = await api('PATCH', '/settings', { MaxPostsPerDay: 3 }, tokens.admin)
  assert.equal(patched.status, 200)
  assert.equal(patched.body.MaxPostsPerDay, 3)

  // Alice has already posted 3 times in the last day.
  const res = await post('alice', 'One too many')
  assert.equal(res.status, 429)
  assert.match(res.body.message, /3 posts per day/)

  await api('PATCH', '/settings', { MaxPostsPerDay: 0 }, tokens.admin)
  assert.equal((await post('alice', 'Unlimited again')).status, 201)
})

test('verification: new accounts wait for an admin when the site requires it', async () => {
  await api('PATCH', '/settings', { RequireVerification: true }, tokens.admin)
  const eve = await register('eve')
  assert.equal(eve.Status, 'Unverified')
  const blocked = await post('eve', 'Hi!')
  assert.equal(blocked.status, 403)
  assert.match(blocked.body.message, /verify/)
  // Unverified people can still read.
  assert.equal((await api('GET', '/feed?scope=everyone', undefined, tokens.eve)).status, 200)

  assert.equal((await api('POST', '/admin-actions', { SystemUserId: ids.eve, Action: 'verify' }, tokens.bob)).status, 403)
  const verified = await api('POST', '/admin-actions', { SystemUserId: ids.eve, Action: 'verify' }, tokens.admin)
  assert.equal(verified.status, 201)
  assert.equal(verified.body.user.Status, 'Active')
  assert.equal(verified.body.user.Password, undefined)
  assert.equal((await post('eve', 'Hi!')).status, 201)
  await api('PATCH', '/settings', { RequireVerification: false }, tokens.admin)
})

test('limits, suspensions and bans', async () => {
  await api('POST', '/admin-actions', { SystemUserId: ids.carol, Action: 'limit' }, tokens.admin)
  assert.equal((await post('carol', 'Can I?')).status, 403)
  await api('POST', '/admin-actions', { SystemUserId: ids.carol, Action: 'activate' }, tokens.admin)
  assert.equal((await post('carol', 'I can.')).status, 201)

  const suspended = await api('POST', '/admin-actions', { SystemUserId: ids.carol, Action: 'suspend', Days: 3 }, tokens.admin)
  assert.equal(suspended.body.user.Status, 'Suspended')
  assert.ok(suspended.body.user.StatusGoodUntil)
  assert.equal((await api('GET', '/feed', undefined, tokens.carol)).status, 401)
  const denied = await login('carol')
  assert.equal(denied.status, 401)
  assert.match(denied.body.message, /suspended until/)

  // Once the suspension lapses, Carol is back.
  await knex('SystemUser').where('SystemUserId', ids.carol)
    .update({ StatusGoodUntil: new Date(Date.now() - 1000).toISOString() })
  const back = await login('carol')
  assert.equal(back.status, 201)
  assert.equal(back.body.user.Status, 'Active')

  await api('POST', '/admin-actions', { SystemUserId: ids.eve, Action: 'ban' }, tokens.admin)
  assert.equal((await api('GET', '/feed', undefined, tokens.eve)).status, 401)
  assert.match((await login('eve')).body.message, /banned/)
  const everyone = await api('GET', '/feed?scope=everyone', undefined, tokens.alice)
  assert.ok(everyone.body.data.every(p => p.poster.Username !== 'eve'))
  const search = await api('GET', '/users?q=eve', undefined, tokens.alice)
  assert.equal(search.body.data.length, 0)

  assert.equal((await api('POST', '/admin-actions', { SystemUserId: ids.admin, Action: 'ban' }, tokens.admin)).status, 400)
})

test('statements older than the TTL are purged', async () => {
  const old = await post('alice', 'Ancient history')
  const oldId = old.body.statement.UserStatementId
  const reply = await post('bob', 'A recent reply', oldId)
  await knex('UserStatement').where('UserStatementId', oldId).update({ created_at: '2020-01-01 00:00:00' })

  assert.equal(await purgeExpiredStatements(knex), 0) // TTL 0 keeps everything
  await api('PATCH', '/settings', { UserStatementTTLDays: 30 }, tokens.admin)
  assert.equal(await purgeExpiredStatements(knex), 1)

  assert.equal((await api('GET', `/statements/${oldId}`, undefined, tokens.alice)).status, 404)
  const kept = await api('GET', `/statements/${reply.body.statement.UserStatementId}`, undefined, tokens.alice)
  assert.equal(kept.status, 200)
  assert.equal(kept.body.statement.Statement, 'A recent reply')
})
