// `npm run demo`: a populated site to look around or develop against.
//
// Uses its own database (db/demo.db3 unless DSSM_DB is set), so it never touches
// your dev site. The first run fills it with a small fictional community; later
// runs just start it. Delete db/demo.db3* to start fresh.

const path = require('path')
process.env.DSSM_DB = process.env.DSSM_DB || path.join(__dirname, '..', 'db', 'demo.db3')

const { start } = require('../src/server')

const PASSWORD = 'demo-password'

const MEMBERS = [
  ['rosa', 'Rosa', 'Alvarez', 'Runs the workshop. Ask me about the bandsaw.'],
  ['theo', 'Theo', 'Park', 'Bikes, mostly. Sometimes furniture.'],
  ['priya', 'Priya', 'Nair', 'Electronics tinkerer and reluctant gardener.'],
  ['sam', 'Sam', 'Okafor', 'Learning to weld. Please stand back.'],
  ['june', 'June', 'Whitfield', 'I fix lamps nobody else will.']
]

// What happened, and how many minutes ago. Each event is replayed through the real
// services, oldest first, and everything it created (posts, reactions, alerts) is
// then dated to that moment, so ids and times run in the same order, as in real use.
const TIMELINE = [
  // Everyone knows Rosa; a few others know each other.
  ...[['theo', 'rosa'], ['priya', 'rosa'], ['sam', 'rosa'], ['june', 'rosa'],
    ['rosa', 'theo'], ['rosa', 'priya'], ['rosa', 'sam'], ['rosa', 'june'],
    ['theo', 'sam'], ['sam', 'theo'], ['priya', 'june'], ['june', 'priya'], ['sam', 'priya']]
    .map(([from, to], i) => ({ minutes: 4000 - i * 60, friend: [from, to] })),

  { minutes: 1500, key: 'weld', post: ['sam', 'First weld that held! It is ugly and I love it.'] },
  { minutes: 1470, react: ['weld', 'june', 'Love'] },
  { minutes: 1460, react: ['weld', 'priya', 'Love'] },
  { minutes: 1450, reply: ['weld', 'rosa', 'Ugly and strong is how everyone starts. Nice work.'] },
  { minutes: 1400, react: ['weld', 'theo', 'Like'] },

  { minutes: 600, key: 'lamp', post: ['june', "Rescued a 1960s brass floor lamp from the curb. New cord, new socket, and it's the best light in my house."] },
  { minutes: 580, react: ['lamp', 'rosa', 'Love'] },
  { minutes: 560, reply: ['lamp', 'priya', 'Curb finds are the best finds.'] },
  { minutes: 540, react: ['lamp', 'theo', 'Like'] },

  { minutes: 300, key: 'clinic', post: ['theo', 'Free bike repair clinic next month at the library. Looking for two more volunteers who can true a wheel.'] },
  { minutes: 280, react: ['clinic', 'rosa', 'Like'] },
  { minutes: 240, react: ['clinic', 'sam', 'Like'] },
  { minutes: 200, share: ['clinic', 'priya'] },

  { minutes: 140, key: 'sensor', post: ['priya', 'Finally finished the solar-powered garden sensor. It texts me when the tomatoes are thirsty, which is more often than I expected.'] },
  { minutes: 130, react: ['sensor', 'rosa', 'Love'] },
  { minutes: 120, reply: ['sensor', 'sam', 'This is amazing. Would you walk me through the wiring some time?'] },
  { minutes: 110, react: ['sensor', 'june', 'Love'] },
  { minutes: 100, react: ['sensor', 'theo', 'Like'] },

  { minutes: 50, key: 'shop', post: ['rosa', "Saturday's open shop is on: 9am to 1pm. Bring a project or just come hang out. Coffee's on me."] },
  { minutes: 47, react: ['shop', 'theo', 'Like'] },
  { minutes: 44, key: 'stand', reply: ['shop', 'theo', "I'll bring the bike stand so people can do tune-ups."] },
  { minutes: 41, react: ['shop', 'priya', 'Love'] },
  { minutes: 38, key: 'drill', reply: ['shop', 'june', 'Is the drill press fixed yet?'] },
  { minutes: 35, react: ['shop', 'sam', 'Like'] },
  { minutes: 31, reply: ['drill', 'rosa', 'New belt came in yesterday. Good as new.'] },
  { minutes: 12, react: ['shop', 'june', 'Like'] }
]

async function seed (app, knex) {
  const [admin, ...others] = MEMBERS
  const account = ([Username, FirstName, LastName, Bio]) =>
    ({ Username, FirstName, LastName, Bio, Email: `${Username}@example.com`, Password: PASSWORD })

  await app.service('setup').create({
    SiteName: 'Maple Street Makers',
    SiteTagline: 'A neighborhood workshop for people who build things',
    Admin: account(admin)
  })
  for (const member of others) await app.service('users').create(account(member))
  await knex('SystemUser').update({ created_at: knex.raw("datetime('now', '-5000 minutes')") })

  const users = new Map()
  for (const row of await knex('SystemUser')) users.set(row.Username, row)
  const as = name => ({ user: users.get(name) })
  const statementIds = new Map()
  const maxId = async (table, column) => (await knex(table).max({ id: column }).first()).id || 0

  for (const event of [...TIMELINE].sort((a, b) => b.minutes - a.minutes)) {
    const before = {
      post: await maxId('UserPost', 'UserPostId'),
      statement: await maxId('UserStatement', 'UserStatementId'),
      alert: await maxId('Alert', 'AlertId'),
      reaction: await maxId('UserReaction', 'UserReactionId'),
      connection: await maxId('Connection', 'ConnectionId')
    }

    if (event.friend) {
      const [from, to] = event.friend
      await app.service('connections').create({ SystemUserId: users.get(to).SystemUserId, Nature: 'Friend' }, as(from))
    } else if (event.post) {
      const [author, text] = event.post
      const made = await app.service('statements').create({ Statement: text }, as(author))
      statementIds.set(event.key, made.statement.UserStatementId)
    } else if (event.reply) {
      const [parent, author, text] = event.reply
      const made = await app.service('statements').create(
        { Statement: text, ReplyToStatementId: statementIds.get(parent) }, as(author))
      if (event.key) statementIds.set(event.key, made.statement.UserStatementId)
    } else if (event.react) {
      const [target, name, Reaction] = event.react
      await app.service('reactions').create({ UserStatementId: statementIds.get(target), Reaction }, as(name))
    } else if (event.share) {
      const [target, name] = event.share
      await app.service('shares').create({ UserStatementId: statementIds.get(target) }, as(name))
    }

    const at = { created_at: knex.raw("datetime('now', ?)", [`-${event.minutes} minutes`]) }
    await knex('UserPost').where('UserPostId', '>', before.post).update(at)
    await knex('UserStatement').where('UserStatementId', '>', before.statement).update(at)
    await knex('Alert').where('AlertId', '>', before.alert).update({ ...at, updated_at: at.created_at })
    await knex('UserReaction').where('UserReactionId', '>', before.reaction).update(at)
    await knex('Connection').where('ConnectionId', '>', before.connection).update(at)
  }
}

async function main () {
  const dssm = await start({ log: { info () {}, warn: console.warn, error: console.error } })
  const { app, knex } = dssm
  if (!(await app.service('setup').find()).IsSetup) {
    await seed(app, knex)
    console.log('Filled the demo site with a small fictional community.')
  }

  console.log(`\nDSSM demo is running at ${dssm.url}`)
  console.log(`Database: ${process.env.DSSM_DB}`)
  console.log(`Sign in as any of these, with the password "${PASSWORD}":`)
  for (const [name] of MEMBERS) console.log(`  ${name}@example.com${name === 'rosa' ? '   (administrator)' : ''}`)

  const shutdown = () => dssm.stop().then(() => process.exit(0), () => process.exit(1))
  process.on('SIGTERM', shutdown)
  process.on('SIGINT', shutdown)
}

main().catch(error => {
  console.error(error)
  process.exit(1)
})
