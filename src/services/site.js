// First-run setup and site-wide settings: this is what makes a DSSM instance
// "your" social site. Setup names the site, sets its rules and creates the
// first administrator; settings lets administrators change the rules later.

const { authenticate } = require('@feathersjs/authentication')
const { BadRequest, Forbidden } = require('@feathersjs/errors')
const { validate, Type, Limit } = require('../validate')
const { getSettings, assertAdmin } = require('../policy')
const { toIso } = require('../hydrate')
const { USER_STATUS } = require('../lookups')

const DEFAULT_SETTINGS = {
  SiteTagline: null,
  RequireVerification: false,
  MaxPostsPerDay: 50,
  MaxRepliesPerDay: 200,
  MaxSharesPerDay: 50,
  MaxNewConnectionsPerDay: 50,
  MaxCharactersPerStatement: 500,
  UserStatementTTLDays: 0
}

const settingsFields = {
  SiteName: Type.String({ minLength: 1, maxLength: 80 }),
  SiteTagline: Type.Optional(Type.Union([Type.String({ maxLength: 200 }), Type.Null()])),
  RequireVerification: Type.Optional(Type.Boolean()),
  MaxPostsPerDay: Type.Optional(Limit),
  MaxRepliesPerDay: Type.Optional(Limit),
  MaxSharesPerDay: Type.Optional(Limit),
  MaxNewConnectionsPerDay: Type.Optional(Limit),
  MaxCharactersPerStatement: Type.Optional(Type.Integer({ minimum: 1, maximum: 100000 })),
  UserStatementTTLDays: Type.Optional(Limit)
}

const setupSchema = Type.Object({
  ...settingsFields,
  Admin: Type.Object({}, { additionalProperties: true })
}, { additionalProperties: false })

const settingsPatchSchema = Type.Object({
  ...settingsFields,
  SiteName: Type.Optional(settingsFields.SiteName)
}, { additionalProperties: false, minProperties: 1 })

const present = settings => settings && {
  ...settings,
  created_at: toIso(settings.created_at),
  updated_at: toIso(settings.updated_at)
}

class SetupService {
  constructor (app) { this.app = app }

  async find () {
    const settings = await getSettings(this.app.get('knex'))
    return { IsSetup: Boolean(settings), settings: present(settings) }
  }

  async create (data) {
    const knex = this.app.get('knex')
    if (await getSettings(knex)) throw new Forbidden('This site has already been set up.')
    validate(setupSchema, data)
    const { Admin, ...fields } = data

    // The users service validates the admin account; create it first so a bad
    // account leaves the site un-set-up and setup can simply be retried.
    const user = await this.app.service('users').create({
      ...Admin, IsAdmin: true, UserStatusId: USER_STATUS.Active
    })
    try {
      await knex('SystemSettings').insert({ ...DEFAULT_SETTINGS, ...fields })
    } catch (error) {
      await knex('SystemUser').where('SystemUserId', user.SystemUserId).del()
      throw new BadRequest(`Could not save settings: ${error.message}`)
    }
    const { Password, ...admin } = user
    return { settings: present(await getSettings(knex)), user: admin }
  }
}

class SettingsService {
  constructor (app) { this.app = app }

  async find () {
    return present(await getSettings(this.app.get('knex')))
  }

  async get () { return this.find() }

  async patch (_id, data, params) {
    if (params.provider) assertAdmin(params.user)
    validate(settingsPatchSchema, data)
    const knex = this.app.get('knex')
    const current = await getSettings(knex)
    if (!current) throw new BadRequest('This site has not been set up yet.')
    await knex('SystemSettings').where('SystemSettingsId', current.SystemSettingsId)
      .update({ ...data, updated_at: knex.fn.now() })
    return this.find()
  }
}

module.exports = app => {
  app.use('setup', new SetupService(app), { methods: ['find', 'create'] })
  app.use('settings', new SettingsService(app), { methods: ['find', 'get', 'patch'] })
  app.service('settings').hooks({ before: { patch: [authenticate('jwt')] } })
}

module.exports.DEFAULT_SETTINGS = DEFAULT_SETTINGS
