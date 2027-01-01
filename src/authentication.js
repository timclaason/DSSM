const { AuthenticationService, JWTStrategy } = require('@feathersjs/authentication')
const { LocalStrategy } = require('@feathersjs/authentication-local')
const { NotAuthenticated } = require('@feathersjs/errors')
const { checkAccountStatus } = require('./policy')

/** Sign in with Email + Password. Suspended and banned accounts are turned away. */
class DssmLocalStrategy extends LocalStrategy {
  async getEntityQuery (query) {
    return { $limit: 1, Email: String(query.Email || '').trim().toLowerCase() }
  }

  async comparePassword (entity, password) {
    const user = await super.comparePassword(entity, password)
    return checkAccountStatus(this.app.get('knex'), user)
  }
}

/** Every request re-checks the account, so a ban or suspension takes effect at once. */
class DssmJwtStrategy extends JWTStrategy {
  async getEntity (id, params) {
    const knex = this.app.get('knex')
    const raw = await knex('SystemUser').where('SystemUserId', id).first()
    if (!raw) throw new NotAuthenticated('This account no longer exists.')
    await checkAccountStatus(knex, raw)
    return super.getEntity(id, params)
  }
}

module.exports = app => {
  app.set('authentication', {
    secret: app.get('secret'),
    entity: 'user',
    service: 'users',
    authStrategies: ['jwt', 'local'],
    jwtOptions: {
      header: { typ: 'access' },
      audience: 'dssm',
      issuer: 'dssm',
      algorithm: 'HS256',
      expiresIn: '7d'
    },
    local: { usernameField: 'Email', passwordField: 'Password' }
  })

  const authentication = new AuthenticationService(app)
  authentication.register('jwt', new DssmJwtStrategy())
  authentication.register('local', new DssmLocalStrategy())
  app.use('authentication', authentication)
}
