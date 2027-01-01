const crypto = require('crypto')
const { AuthenticationService, JWTStrategy } = require('@feathersjs/authentication')
const { LocalStrategy } = require('@feathersjs/authentication-local')
const { NotAuthenticated } = require('@feathersjs/errors')
const { checkAccountStatus } = require('./policy')

const normalizeEmail = value => String(value || '').trim().toLowerCase()
const MISSING = Symbol('missing account')

/**
 * Sign in with Email + Password.
 * - Failed attempts are capped per email and per IP address.
 * - An unknown email costs the same bcrypt work as a wrong password, so response
 *   times don't reveal which emails have accounts.
 * - Suspended and banned accounts are turned away.
 */
class DssmLocalStrategy extends LocalStrategy {
  async getEntityQuery (query) {
    return { $limit: 1, Email: normalizeEmail(query.Email) }
  }

  async findEntity (username, params) {
    try {
      return await super.findEntity(username, params)
    } catch (error) {
      if (!(error instanceof NotAuthenticated)) throw error
      if (!this.dummyHash) this.dummyHash = this.hashPassword(crypto.randomBytes(24).toString('hex'))
      return { [MISSING]: true, Password: await this.dummyHash }
    }
  }

  async comparePassword (entity, password) {
    const user = await super.comparePassword(entity, password)
    if (user[MISSING]) throw new NotAuthenticated(this.configuration.errorMessage)
    return checkAccountStatus(this.app.get('knex'), user)
  }

  async authenticate (data, params) {
    const limiters = this.app.get('limiters')
    const emailKey = normalizeEmail(data && data.Email)
    const ipKey = params.ip || 'unknown'
    limiters.loginEmail.check(emailKey)
    limiters.loginIp.check(ipKey)
    try {
      const result = await super.authenticate(data, params)
      limiters.loginEmail.clear(emailKey)
      return result
    } catch (error) {
      if (error instanceof NotAuthenticated && error.message === this.configuration.errorMessage) {
        limiters.loginEmail.hit(emailKey)
        limiters.loginIp.hit(ipKey)
      }
      throw error
    }
  }
}

/**
 * Every request re-checks the account, so a ban or suspension takes effect at
 * once, and a token from before the last password change or reset is refused.
 */
class DssmJwtStrategy extends JWTStrategy {
  async getEntity (id, params) {
    const knex = this.app.get('knex')
    const raw = await knex('SystemUser').where('SystemUserId', id).first()
    if (!raw) throw new NotAuthenticated('This account no longer exists.')
    await checkAccountStatus(knex, raw)
    return super.getEntity(id, params)
  }

  async authenticate (authentication, params) {
    const result = await super.authenticate(authentication, params)
    const { sub, ver = 0 } = result.authentication.payload
    const row = await this.app.get('knex')('SystemUser').where('SystemUserId', sub).first('TokenVersion')
    if (!row || row.TokenVersion !== ver) {
      throw new NotAuthenticated('Your session has ended. Please sign in again.')
    }
    return result
  }
}

/** Stamps each new token with the account's current TokenVersion. */
class DssmAuthenticationService extends AuthenticationService {
  async getPayload (authResult, params) {
    const payload = await super.getPayload(authResult, params)
    const user = authResult.user
    if (!user) return payload
    const row = await this.app.get('knex')('SystemUser').where('SystemUserId', user.SystemUserId).first('TokenVersion')
    return { ...payload, ver: row ? row.TokenVersion : 0 }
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

  const authentication = new DssmAuthenticationService(app)
  authentication.register('jwt', new DssmJwtStrategy())
  authentication.register('local', new DssmLocalStrategy())
  app.use('authentication', authentication)
}
