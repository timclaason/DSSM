// Administrator actions on accounts (issue #5): verify, limit, suspend, ban,
// reinstate, and grant or remove administrator rights.
//
//   POST /admin-actions { SystemUserId, Action, Days? }
//
// Limit and suspend take an optional Days; once it passes, the account returns
// to Active the next time the person signs in or makes a request.

const { authenticate } = require('@feathersjs/authentication')
const { BadRequest, NotFound } = require('@feathersjs/errors')
const { validate, Type, Id } = require('../validate')
const { assertAdmin } = require('../policy')
const { USER_STATUS } = require('../lookups')

const ACTIONS = ['verify', 'activate', 'limit', 'suspend', 'ban', 'promote', 'demote']
const NOT_ON_SELF = ['limit', 'suspend', 'ban', 'demote']

const actionSchema = Type.Object({
  SystemUserId: Id,
  Action: Type.Union(ACTIONS.map(a => Type.Literal(a))),
  Days: Type.Optional(Type.Integer({ minimum: 1, maximum: 3650 }))
}, { additionalProperties: false })

class AdminActionsService {
  constructor (app) { this.app = app }

  async create (data, params) {
    if (params.provider) assertAdmin(params.user)
    validate(actionSchema, data)
    const knex = this.app.get('knex')
    const { SystemUserId, Action, Days } = data
    const target = await knex('SystemUser').where('SystemUserId', SystemUserId).first()
    if (!target) throw new NotFound('No such user.')
    if (params.user && params.user.SystemUserId === SystemUserId && NOT_ON_SELF.includes(Action)) {
      throw new BadRequest(`You cannot ${Action} yourself.`)
    }

    const until = Days ? new Date(Date.now() + Days * 86400000).toISOString() : null
    const changes = {
      verify: { UserStatusId: USER_STATUS.Active, StatusGoodUntil: null },
      activate: { UserStatusId: USER_STATUS.Active, StatusGoodUntil: null },
      limit: { UserStatusId: USER_STATUS.Limited, StatusGoodUntil: until },
      suspend: { UserStatusId: USER_STATUS.Suspended, StatusGoodUntil: until },
      ban: { UserStatusId: USER_STATUS.Banned, StatusGoodUntil: null },
      promote: { IsAdmin: true },
      demote: { IsAdmin: false }
    }[Action]
    if (Action === 'verify' && target.UserStatusId !== USER_STATUS.Unverified) {
      throw new BadRequest('That account is already verified.')
    }

    await knex('SystemUser').where('SystemUserId', SystemUserId)
      .update({ ...changes, updated_at: knex.fn.now() })
    const { Password, ...user } = await this.app.service('users').get(SystemUserId)
    return { Action, user }
  }
}

module.exports = app => {
  app.use('admin-actions', new AdminActionsService(app), { methods: ['create'] })
  app.service('admin-actions').hooks({ before: { all: [authenticate('jwt')] } })
}
