// Connections are directional: each row is one person's relationship to another.
// Friend and Acquaintance put that person's posts in your feed; Mute hides them;
// Block hides them and stops them from interacting with you.

const { requireAuth } = require('../security')
const { BadRequest, Forbidden, NotFound } = require('@feathersjs/errors')
const { validate, Type, Id } = require('../validate')
const { getSettings, assertCanParticipate, assertDailyLimit, hasBlocked } = require('../policy')
const { publicUser, toIso } = require('../hydrate')
const { CONNECTION_NATURE, CONNECTION_NATURE_NAME, USER_STATUS } = require('../lookups')
const { alertConnection, clearConnection } = require('../alerts')

const SOCIAL = [CONNECTION_NATURE.Friend, CONNECTION_NATURE.Acquaintance]

const createSchema = Type.Object({
  SystemUserId: Id,
  Nature: Type.Union(Object.keys(CONNECTION_NATURE).map(n => Type.Literal(n)))
}, { additionalProperties: false })

const present = row => ({
  ConnectionId: row.ConnectionId,
  Nature: CONNECTION_NATURE_NAME[row.ConnectionNatureId],
  user: publicUser(row),
  created_at: toIso(row.created_at)
})

class ConnectionsService {
  constructor (app) { this.app = app }

  /** Your connections, or with ?direction=incoming the people who friended or follow you. */
  async find (params) {
    const knex = this.app.get('knex')
    const me = params.user.SystemUserId
    const q = params.query || {}
    const incoming = q.direction === 'incoming'
    const rows = knex('Connection as c')
      .join('SystemUser as u', 'u.SystemUserId', incoming ? 'c.SystemUserId1' : 'c.SystemUserId2')
      .where(incoming ? 'c.SystemUserId2' : 'c.SystemUserId1', me)
      .whereNot('u.UserStatusId', USER_STATUS.Banned)
      .select('c.ConnectionId', 'c.ConnectionNatureId', 'c.created_at',
        'u.SystemUserId', 'u.Username', 'u.FirstName', 'u.LastName')
      .orderBy('u.Username')
    // Never reveal who has muted or blocked you.
    if (incoming) rows.whereIn('c.ConnectionNatureId', SOCIAL)
    if (q.Nature && CONNECTION_NATURE[q.Nature]) rows.where('c.ConnectionNatureId', CONNECTION_NATURE[q.Nature])
    return (await rows).map(present)
  }

  /** Connect to someone, or change an existing connection's nature. */
  async create (data, params) {
    validate(createSchema, data)
    const knex = this.app.get('knex')
    const user = params.user
    const me = user.SystemUserId
    const target = data.SystemUserId
    const natureId = CONNECTION_NATURE[data.Nature]
    if (target === me) throw new BadRequest('You cannot connect to yourself.')

    const other = await knex('SystemUser').where('SystemUserId', target).first('UserStatusId')
    if (!other || other.UserStatusId === USER_STATUS.Banned) throw new NotFound('No such user.')

    // Muting and blocking are always allowed; making friends needs an active account.
    if (SOCIAL.includes(natureId)) {
      if (params.provider) assertCanParticipate(user)
      if (await hasBlocked(knex, target, me)) throw new Forbidden('You cannot connect with this person.')
    }

    const existing = await knex('Connection').where({ SystemUserId1: me, SystemUserId2: target }).first()
    if (existing) {
      await knex('Connection').where('ConnectionId', existing.ConnectionId)
        .update({ ConnectionNatureId: natureId, updated_at: knex.fn.now() })
    } else {
      if (SOCIAL.includes(natureId)) {
        const settings = await getSettings(knex)
        await assertDailyLimit(knex,
          knex('Connection').where('SystemUserId1', me).whereIn('ConnectionNatureId', SOCIAL),
          settings.MaxNewConnectionsPerDay, 'new connections')
      }
      await knex('Connection').insert({ SystemUserId1: me, SystemUserId2: target, ConnectionNatureId: natureId })
    }
    await alertConnection(knex, {
      actorId: me, targetId: target, natureId, previousNatureId: existing ? existing.ConnectionNatureId : null
    })
    return this._one(knex, { 'c.SystemUserId1': me, 'c.SystemUserId2': target })
  }

  async remove (id, params) {
    const knex = this.app.get('knex')
    const found = await this._one(knex, { 'c.ConnectionId': id, 'c.SystemUserId1': params.user.SystemUserId })
    if (!found) throw new NotFound('No such connection.')
    await knex('Connection').where('ConnectionId', id).del()
    await clearConnection(knex, { actorId: params.user.SystemUserId, targetId: found.user.SystemUserId })
    return found
  }

  async _one (knex, where) {
    const row = await knex('Connection as c')
      .join('SystemUser as u', 'u.SystemUserId', 'c.SystemUserId2')
      .where(where)
      .first('c.ConnectionId', 'c.ConnectionNatureId', 'c.created_at',
        'u.SystemUserId', 'u.Username', 'u.FirstName', 'u.LastName')
    return row && present(row)
  }
}

module.exports = app => {
  app.use('connections', new ConnectionsService(app), { methods: ['find', 'create', 'remove'] })
  app.service('connections').hooks({ before: { all: requireAuth } })
}
