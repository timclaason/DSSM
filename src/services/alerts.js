// Reading alerts.
//
//   GET   /alerts                    newest first: { data, nextBefore, unreadCount }
//   GET   /alerts?unread=true        only unread ones
//   GET   /alerts?limit=0            just the unreadCount (for a badge)
//   PATCH /alerts/:id  { IsRead }    mark one read or unread
//   PATCH /alerts      { IsRead }    mark all of yours read (or unread)
//
// Page with ?before=<nextBefore>&limit=20.

const { BadRequest, NotFound } = require('@feathersjs/errors')
const { requireAuth } = require('../security')
const { validate, Type } = require('../validate')
const { hiddenUserIds } = require('../policy')
const { publicUser, toIso } = require('../hydrate')
const {
  ALERT_TYPE_NAME, REACTION_TYPE_NAME, CONNECTION_NATURE_NAME
} = require('../lookups')

const EXCERPT_LENGTH = 140

const patchSchema = Type.Object({ IsRead: Type.Boolean() }, { additionalProperties: false })

const excerpt = text => {
  const chars = [...text]
  return chars.length > EXCERPT_LENGTH ? `${chars.slice(0, EXCERPT_LENGTH - 1).join('')}…` : text
}

class AlertsService {
  constructor (app) { this.app = app }

  /** Alerts the viewer may see: from people they haven't hidden, about statements that still exist. */
  _visible (me) {
    const knex = this.app.get('knex')
    return knex('Alert as a')
      .leftJoin('UserStatement as s', 's.UserStatementId', 'a.UserStatementId')
      .where('a.RecipientUserId', me)
      .whereNotIn('a.ActorUserId', hiddenUserIds(knex, me))
      .where(q => q.whereNull('a.UserStatementId').orWhere('s.IsDeleted', false))
  }

  async _unreadCount (me) {
    const [{ n }] = await this._visible(me).where('a.IsRead', false).count({ n: '*' })
    return Number(n)
  }

  async find (params) {
    const knex = this.app.get('knex')
    const me = params.user.SystemUserId
    const q = params.query || {}
    const limit = q.limit === undefined ? 20 : Math.min(Math.max(Number(q.limit) || 0, 0), 50)
    const unreadCount = await this._unreadCount(me)
    if (limit === 0) return { data: [], nextBefore: null, unreadCount }

    const rows = this._visible(me)
      .select('a.*', 's.Statement', 's.OriginalStatementId')
      .orderBy('a.AlertId', 'desc')
      .limit(limit + 1)
    if (Number(q.before)) rows.where('a.AlertId', '<', Number(q.before))
    if (q.unread === 'true' || q.unread === true) rows.where('a.IsRead', false)
    const found = await rows
    const page = found.slice(0, limit)

    const actors = await knex('SystemUser')
      .whereIn('SystemUserId', [...new Set(page.map(a => a.ActorUserId))])
      .select('SystemUserId', 'Username', 'FirstName', 'LastName')
    const actorById = new Map(actors.map(u => [u.SystemUserId, publicUser(u)]))

    return {
      data: page.map(a => ({
        AlertId: a.AlertId,
        Type: ALERT_TYPE_NAME[a.AlertTypeId],
        IsRead: Boolean(a.IsRead),
        actor: actorById.get(a.ActorUserId),
        Reaction: a.ReactionTypeId ? REACTION_TYPE_NAME[a.ReactionTypeId] : null,
        Nature: a.ConnectionNatureId ? CONNECTION_NATURE_NAME[a.ConnectionNatureId] : null,
        statement: a.UserStatementId
          ? {
              UserStatementId: a.UserStatementId,
              // The thread to open: the root for a reply, or the statement itself.
              ThreadStatementId: a.OriginalStatementId || a.UserStatementId,
              Excerpt: excerpt(a.Statement)
            }
          : null,
        created_at: toIso(a.created_at),
        updated_at: toIso(a.updated_at)
      })),
      nextBefore: found.length > limit ? page[page.length - 1].AlertId : null,
      unreadCount
    }
  }

  async patch (id, data, params) {
    validate(patchSchema, data)
    const knex = this.app.get('knex')
    const me = params.user.SystemUserId
    const rows = knex('Alert').where('RecipientUserId', me)
    if (id !== null && id !== undefined) {
      if (!Number(id)) throw new BadRequest('Invalid alert id.')
      rows.where('AlertId', Number(id))
      const exists = await knex('Alert').where({ RecipientUserId: me, AlertId: Number(id) }).first('AlertId')
      if (!exists) throw new NotFound('No such alert.')
    }
    // Only touch alerts whose state changes, so updated_at keeps meaning "read since".
    const changed = await rows.whereNot('IsRead', data.IsRead)
      .update({ IsRead: data.IsRead, updated_at: knex.fn.now() })
    return { updated: changed, unreadCount: await this._unreadCount(me) }
  }
}

module.exports = app => {
  app.use('alerts', new AlertsService(app), { methods: ['find', 'patch'] })
  app.service('alerts').hooks({ before: { all: requireAuth } })
}
