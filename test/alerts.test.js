// Alerts for replies, reactions and connections.
const { test, before, after } = require('node:test')
const assert = require('node:assert/strict')
const { startTestServer, person, PASSWORD } = require('./helpers')
const { purgeOldAlerts } = require('../src/alerts')

let site
const t = {} // tokens by name
const id = {} // user ids by name

const api = (...args) => site.request(...args)
const as = name => ({
  get: path => api('GET', path, undefined, t[name]),
  post: (path, body) => api('POST', path, body, t[name]),
  patch: (path, body) => api('PATCH', path, body, t[name]),
  del: path => api('DELETE', path, undefined, t[name])
})
const alertsOf = async name => (await as(name).get('/alerts')).body
const say = async (name, Statement, ReplyToStatementId) =>
  (await as(name).post('/statements', { Statement, ...(ReplyToStatementId ? { ReplyToStatementId } : {}) })).body.statement.UserStatementId

async function register (name) {
  const res = await api('POST', '/users', person(name))
  assert.equal(res.status, 201, JSON.stringify(res.body))
  id[name] = res.body.SystemUserId
  const auth = await api('POST', '/authentication', { strategy: 'local', Email: `${name}@example.com`, Password: PASSWORD })
  t[name] = auth.body.accessToken
}

/** Delete every alert, so each test starts from a clean count. */
async function clearAll () {
  await site.knex('Alert').del()
}

before(async () => {
  site = await startTestServer()
  await api('POST', '/setup', { SiteName: 'Alerts', Admin: person('admin') })
  for (const name of ['ann', 'ben', 'cat', 'dan']) await register(name)
})

after(() => site.close())

test('alerts need a signed-in user', async () => {
  assert.equal((await api('GET', '/alerts')).status, 401)
})

test('a reply alerts the person answered and the thread starter, once each', async () => {
  await clearAll()
  const root = await say('ann', 'Root post')
  const benReply = await say('ben', 'Ben answers', root)

  let ann = await alertsOf('ann')
  assert.equal(ann.unreadCount, 1)
  assert.equal(ann.data[0].Type, 'Reply')
  assert.equal(ann.data[0].actor.Username, 'ben')
  assert.equal(ann.data[0].statement.UserStatementId, benReply)
  assert.equal(ann.data[0].statement.ThreadStatementId, root)
  assert.equal(ann.data[0].statement.Excerpt, 'Ben answers')
  assert.equal(ann.data[0].IsRead, false)

  // Cat answers Ben: Ben is told, and so is Ann, who started the thread.
  await say('cat', 'Cat answers Ben', benReply)
  assert.equal((await alertsOf('ben')).unreadCount, 1)
  ann = await alertsOf('ann')
  assert.equal(ann.unreadCount, 2)
  assert.equal(ann.data[0].actor.Username, 'cat')

  // Ann answers Cat: Cat is told; Ann is never alerted about herself.
  await say('ann', 'Ann answers Cat', (await as('ann').get(`/statements/${root}`)).body.replies[1].UserStatementId)
  assert.equal((await alertsOf('cat')).unreadCount, 1)
  assert.equal((await alertsOf('ann')).unreadCount, 2)

  // Replying to yourself alerts no one.
  const solo = await say('dan', 'Thinking out loud')
  await say('dan', 'Still thinking', solo)
  assert.equal((await alertsOf('dan')).unreadCount, 0)
})

test('reactions alert the author; changing one updates it, taking it back removes it', async () => {
  await clearAll()
  const s = await say('ann', 'React to me')
  await as('ben').post('/reactions', { UserStatementId: s, Reaction: 'Like' })
  let ann = await alertsOf('ann')
  assert.equal(ann.unreadCount, 1)
  assert.equal(ann.data[0].Type, 'Reaction')
  assert.equal(ann.data[0].Reaction, 'Like')
  assert.equal(ann.data[0].statement.Excerpt, 'React to me')

  await as('ben').post('/reactions', { UserStatementId: s, Reaction: 'Love' })
  ann = await alertsOf('ann')
  assert.equal(ann.data.length, 1)
  assert.equal(ann.data[0].Reaction, 'Love')

  await as('ben').del(`/reactions/${s}`)
  assert.equal((await alertsOf('ann')).data.length, 0)

  await as('ann').post('/reactions', { UserStatementId: s, Reaction: 'Love' })
  assert.equal((await alertsOf('ann')).data.length, 0)
})

test('being added as a friend or acquaintance alerts you; mutes and blocks never do', async () => {
  await clearAll()
  const friend = await as('ben').post('/connections', { SystemUserId: id.dan, Nature: 'Friend' })
  let dan = await alertsOf('dan')
  assert.equal(dan.unreadCount, 1)
  assert.equal(dan.data[0].Type, 'Connection')
  assert.equal(dan.data[0].Nature, 'Friend')
  assert.equal(dan.data[0].statement, null)

  await as('ben').post('/connections', { SystemUserId: id.dan, Nature: 'Acquaintance' })
  dan = await alertsOf('dan')
  assert.equal(dan.data.length, 1)
  assert.equal(dan.data[0].Nature, 'Acquaintance')

  // Switching to Mute quietly withdraws the alert.
  await as('ben').post('/connections', { SystemUserId: id.dan, Nature: 'Mute' })
  assert.equal((await alertsOf('dan')).data.length, 0)

  // Back to Friend: a fresh alert.
  await as('ben').post('/connections', { SystemUserId: id.dan, Nature: 'Friend' })
  assert.equal((await alertsOf('dan')).unreadCount, 1)

  // Removing the connection withdraws it too.
  await as('ben').del(`/connections/${friend.body.ConnectionId}`)
  assert.equal((await alertsOf('dan')).data.length, 0)

  await as('cat').post('/connections', { SystemUserId: id.dan, Nature: 'Block' })
  await as('ann').post('/connections', { SystemUserId: id.dan, Nature: 'Mute' })
  assert.equal((await alertsOf('dan')).data.length, 0)
  await site.knex('Connection').whereIn('SystemUserId1', [id.ann, id.cat]).where('SystemUserId2', id.dan).del()
})

test('muting someone hides their alerts, including ones that already arrived', async () => {
  await clearAll()
  const s = await say('cat', 'Cat speaks')
  await say('dan', 'Dan replies', s)
  assert.equal((await alertsOf('cat')).unreadCount, 1)

  const mute = await as('cat').post('/connections', { SystemUserId: id.dan, Nature: 'Mute' })
  let cat = await alertsOf('cat')
  assert.equal(cat.unreadCount, 0)
  assert.equal(cat.data.length, 0)

  // New activity from a muted person creates nothing.
  await as('dan').post('/reactions', { UserStatementId: s, Reaction: 'Angry' })
  await as('cat').del(`/connections/${mute.body.ConnectionId}`)
  cat = await alertsOf('cat')
  assert.deepEqual(cat.data.map(a => a.Type), ['Reply'])
})

test('alerts about deleted statements disappear', async () => {
  await clearAll()
  const s = await say('ann', 'Soon gone')
  const r = await say('ben', 'Reply to soon gone', s)
  await as('ben').post('/reactions', { UserStatementId: s, Reaction: 'Like' })
  assert.equal((await alertsOf('ann')).data.length, 2)

  await as('ben').del(`/statements/${r}`)
  assert.deepEqual((await alertsOf('ann')).data.map(a => a.Type), ['Reaction'])
  await as('ann').del(`/statements/${s}`)
  assert.equal((await alertsOf('ann')).unreadCount, 0)
})

test('reading, marking read, and paging', async () => {
  await clearAll()
  const s = await say('ann', 'Popular')
  for (const name of ['ben', 'cat', 'dan']) await say(name, `Reply from ${name}`, s)

  const count = await as('ann').get('/alerts?limit=0')
  assert.deepEqual(count.body, { data: [], nextBefore: null, unreadCount: 3 })

  const first = await as('ann').get('/alerts?limit=2')
  assert.deepEqual(first.body.data.map(a => a.actor.Username), ['dan', 'cat'])
  const second = await as('ann').get(`/alerts?limit=2&before=${first.body.nextBefore}`)
  assert.deepEqual(second.body.data.map(a => a.actor.Username), ['ben'])
  assert.equal(second.body.nextBefore, null)

  const one = await as('ann').patch(`/alerts/${first.body.data[0].AlertId}`, { IsRead: true })
  assert.equal(one.status, 200)
  assert.equal(one.body.unreadCount, 2)
  const unread = await as('ann').get('/alerts?unread=true')
  assert.deepEqual(unread.body.data.map(a => a.actor.Username), ['cat', 'ben'])

  // Nobody can mark someone else's alert.
  assert.equal((await as('ben').patch(`/alerts/${first.body.data[0].AlertId}`, { IsRead: false })).status, 404)
  assert.equal((await as('ann').patch('/alerts/1', { IsRead: 'yes' })).status, 400)

  const all = await as('ann').patch('/alerts', { IsRead: true })
  assert.equal(all.body.updated, 2)
  assert.equal(all.body.unreadCount, 0)
  assert.ok((await alertsOf('ann')).data.every(a => a.IsRead))
})

test('long statements are cut short in alerts', async () => {
  await clearAll()
  const s = await say('ann', 'Short')
  await say('ben', 'word '.repeat(60).trim(), s)
  const excerpt = (await alertsOf('ann')).data[0].statement.Excerpt
  assert.equal([...excerpt].length, 140)
  assert.ok(excerpt.endsWith('…'))
})

test('old read alerts are purged; unread ones are kept', async () => {
  await clearAll()
  const s = await say('ann', 'Old news')
  await say('ben', 'Old reply', s)
  await say('cat', 'Another old reply', s)
  const [older, newer] = (await alertsOf('ann')).data.map(a => a.AlertId).sort((a, b) => a - b)
  await as('ann').patch(`/alerts/${older}`, { IsRead: true })
  await site.knex('Alert').whereIn('AlertId', [older, newer]).update({ updated_at: '2020-01-01 00:00:00' })

  assert.equal(await purgeOldAlerts(site.knex), 1)
  assert.deepEqual((await alertsOf('ann')).data.map(a => a.AlertId), [newer])
})
