const { KnexService } = require('@feathersjs/knex')
const { authenticate } = require('@feathersjs/authentication')
const { hooks: { hashPassword } } = require('@feathersjs/authentication-local')
const { BadRequest, Forbidden, MethodNotAllowed, NotFound } = require('@feathersjs/errors')
const { validate, Type } = require('../validate')
const { getSettings, hiddenUserIds } = require('../policy')
const { toIso } = require('../hydrate')
const { USER_STATUS, USER_STATUS_NAME, CONNECTION_NATURE } = require('../lookups')

const Name = Type.String({ minLength: 1, maxLength: 100 })
const Email = Type.String({ pattern: '^[^@\\s]+@[^@\\s]+\\.[^@\\s]+$', maxLength: 254 })
const Password = Type.String({ minLength: 8, maxLength: 200 })
const Bio = Type.String({ maxLength: 500 })

const registrationSchema = Type.Object({
  Username: Type.String({ pattern: '^[A-Za-z0-9_]{3,30}$' }),
  FirstName: Name,
  LastName: Name,
  Email,
  Password,
  Bio: Type.Optional(Bio)
}, { additionalProperties: false })

const profilePatchSchema = Type.Object({
  FirstName: Type.Optional(Name),
  LastName: Type.Optional(Name),
  Bio: Type.Optional(Type.Union([Bio, Type.Null()])),
  Password: Type.Optional(Password)
}, { additionalProperties: false, minProperties: 1 })

const disallowExternal = context => {
  if (context.params.provider) throw new MethodNotAllowed(`Cannot ${context.method} users.`)
}

/** Registration, plus the internal create used by first-run setup. */
const prepareCreate = async context => {
  const knex = context.app.get('knex')
  const external = Boolean(context.params.provider)
  const { IsAdmin, UserStatusId, ...fields } = context.data
  // Outside callers may not send IsAdmin or UserStatusId at all.
  validate(registrationSchema, external ? context.data : fields)

  const settings = await getSettings(knex)
  if (external && !settings) throw new BadRequest('This site has not been set up yet.')

  const data = { ...fields, Email: fields.Email.trim().toLowerCase() }
  const taken = await knex('SystemUser')
    .where('Email', data.Email)
    .orWhereRaw('lower(Username) = lower(?)', [data.Username])
    .first('Email')
  if (taken) {
    throw new BadRequest(taken.Email === data.Email
      ? 'That email is already registered.'
      : 'That username is taken.')
  }

  if (external) {
    data.IsAdmin = false
    data.UserStatusId = settings.RequireVerification ? USER_STATUS.Unverified : USER_STATUS.Active
  } else {
    data.IsAdmin = Boolean(IsAdmin)
    data.UserStatusId = UserStatusId || USER_STATUS.Active
  }
  context.data = data
}

/** Users may edit only their own profile, and only these fields. */
const preparePatch = context => {
  if (!context.params.provider) return
  const { user } = context.params
  if (Number(context.id) !== user.SystemUserId) {
    throw new Forbidden('You can only edit your own profile.')
  }
  validate(profilePatchSchema, context.data)
  context.data = { ...context.data, updated_at: context.app.get('knex').fn.now() }
}

/** Outside callers may only filter on a few safe fields (never Email or Password). */
const sanitizeFind = async context => {
  if (!context.params.provider) return
  const { user } = context.params
  const knex = context.app.get('knex')
  const q = context.params.query || {}
  const query = {
    $limit: Math.min(Number(q.$limit) || 20, 100),
    $skip: Number(q.$skip) || 0,
    $sort: { Username: 1 }
  }
  if (q.Username) query.Username = String(q.Username)
  if (typeof q.q === 'string' && q.q.trim()) {
    const like = `%${q.q.trim().replace(/[%_]/g, '')}%`
    query.$or = [
      { Username: { $like: like } },
      { FirstName: { $like: like } },
      { LastName: { $like: like } }
    ]
  }
  if (user.IsAdmin) {
    if (q.UserStatusId) query.UserStatusId = Number(q.UserStatusId)
  } else {
    const hidden = (await hiddenUserIds(knex, user.SystemUserId)).map(r => r.id)
    query.UserStatusId = { $ne: USER_STATUS.Banned }
    if (hidden.length) query.SystemUserId = { $nin: hidden }
  }
  context.params.query = query
}

/** People who blocked the viewer, and banned people, are not found (admins excepted). */
const guardGet = async context => {
  if (!context.params.provider || !context.params.user) return
  const viewer = context.params.user
  if (viewer.IsAdmin || Number(context.id) === viewer.SystemUserId) return
  const knex = context.app.get('knex')
  const target = await knex('SystemUser').where('SystemUserId', context.id).first('UserStatusId')
  const blocked = await knex('Connection').where({
    SystemUserId1: context.id, SystemUserId2: viewer.SystemUserId, ConnectionNatureId: CONNECTION_NATURE.Block
  }).first()
  if (!target || target.UserStatusId === USER_STATUS.Banned || blocked) {
    throw new NotFound(`No record found for id '${context.id}'`)
  }
}

const formatUser = (record, viewer, external) => {
  const out = {
    ...record,
    IsAdmin: Boolean(record.IsAdmin),
    Status: USER_STATUS_NAME[record.UserStatusId],
    created_at: toIso(record.created_at),
    updated_at: toIso(record.updated_at)
  }
  if (!external) return out
  delete out.Password
  const canSeePrivate = !viewer || viewer.IsAdmin || viewer.SystemUserId === record.SystemUserId
  if (!canSeePrivate) {
    delete out.Email
    delete out.StatusGoodUntil
  }
  return out
}

const formatResult = context => {
  const external = Boolean(context.params.provider)
  const viewer = context.params.user
  const fmt = r => formatUser(r, viewer, external)
  const result = context.result
  if (Array.isArray(result)) context.result = result.map(fmt)
  else if (result && Array.isArray(result.data)) context.result = { ...result, data: result.data.map(fmt) }
  else if (result) context.result = fmt(result)
}

/** On an external get, say how the viewer is connected to this person. */
const addConnection = async context => {
  const viewer = context.params.user
  if (!context.params.provider || !viewer || viewer.SystemUserId === context.result.SystemUserId) return
  const knex = context.app.get('knex')
  const conn = await knex('Connection as c')
    .join('ConnectionNature as n', 'n.ConnectionNatureId', 'c.ConnectionNatureId')
    .where({ 'c.SystemUserId1': viewer.SystemUserId, 'c.SystemUserId2': context.result.SystemUserId })
    .first('c.ConnectionId', 'n.Nature')
  context.result = { ...context.result, Connection: conn || null }
}

module.exports = app => {
  app.use('users', new KnexService({
    Model: app.get('knex'),
    name: 'SystemUser',
    id: 'SystemUserId',
    paginate: { default: 20, max: 100 }
  }), { methods: ['find', 'get', 'create', 'patch', 'update', 'remove'] })

  app.service('users').hooks({
    before: {
      find: [authenticate('jwt'), sanitizeFind],
      get: [authenticate('jwt'), guardGet],
      create: [prepareCreate, hashPassword('Password')],
      update: [disallowExternal],
      patch: [authenticate('jwt'), preparePatch, hashPassword('Password')],
      remove: [disallowExternal]
    },
    after: {
      all: [formatResult],
      get: [addConnection]
    }
  })
}
