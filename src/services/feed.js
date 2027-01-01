// Feed, phase 1 (issue #6): what appears depends on your connections,
// and it is ordered by recency, newest first.
//
//   GET /feed                          you plus your Friends and Acquaintances
//   GET /feed?scope=everyone           every post on the site
//   GET /feed?scope=user&SystemUserId=7  one person's posts, replies and shares
//
// Page with ?before=<nextBefore from the last page>&limit=20.
// Muted, blocked, blocking and banned people never appear, and neither does
// anything they wrote that someone else shared.

const { authenticate } = require('@feathersjs/authentication')
const { BadRequest, NotFound } = require('@feathersjs/errors')
const { hiddenUserIds } = require('../policy')
const { hydratePosts } = require('../hydrate')
const { STATEMENT_NATURE, CONNECTION_NATURE } = require('../lookups')

const TOP_LEVEL = [STATEMENT_NATURE.OriginalPost, STATEMENT_NATURE.Share]

class FeedService {
  constructor (app) { this.app = app }

  async find (params) {
    const knex = this.app.get('knex')
    const me = params.user.SystemUserId
    const q = params.query || {}
    const scope = q.scope || 'connections'
    const limit = Math.min(Math.max(Number(q.limit) || 20, 1), 50)
    const before = Number(q.before) || null

    const rows = knex('UserPost as p')
      .join('UserStatement as s', 's.UserStatementId', 'p.UserStatementId')
      .where('s.IsDeleted', false)
      .whereNotIn('p.SystemUserId', hiddenUserIds(knex, me))
      .whereNotIn('s.SystemUserId', hiddenUserIds(knex, me))
      .select('p.*')
      .orderBy('p.UserPostId', 'desc')
      .limit(limit + 1)

    if (scope === 'connections') {
      rows.whereIn('p.StatementNatureId', TOP_LEVEL).where(function () {
        this.where('p.SystemUserId', me).orWhereIn('p.SystemUserId',
          knex('Connection').select('SystemUserId2').where('SystemUserId1', me)
            .whereIn('ConnectionNatureId', [CONNECTION_NATURE.Friend, CONNECTION_NATURE.Acquaintance]))
      })
    } else if (scope === 'everyone') {
      rows.whereIn('p.StatementNatureId', TOP_LEVEL)
    } else if (scope === 'user') {
      const target = Number(q.SystemUserId)
      if (!target) throw new BadRequest('scope=user needs a SystemUserId.')
      const hidden = (await hiddenUserIds(knex, me)).map(r => r.id)
      if (hidden.includes(target) && target !== me) throw new NotFound('No such user.')
      rows.where('p.SystemUserId', target)
    } else {
      throw new BadRequest('scope must be connections, everyone or user.')
    }
    if (before) rows.where('p.UserPostId', '<', before)

    const found = await rows
    const page = found.slice(0, limit)
    return {
      data: await hydratePosts(knex, page, me),
      nextBefore: found.length > limit ? page[page.length - 1].UserPostId : null
    }
  }
}

module.exports = app => {
  app.use('feed', new FeedService(app), { methods: ['find'] })
  app.service('feed').hooks({ before: { all: [authenticate('jwt')] } })
}
