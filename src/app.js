const path = require('path')
const { feathers } = require('@feathersjs/feathers')
const {
  koa, rest, bodyParser, parseAuthentication, serveStatic
} = require('@feathersjs/koa')

const authentication = require('./authentication')
const users = require('./services/users')
const site = require('./services/site')
const connections = require('./services/connections')
const statements = require('./services/statements')
const feed = require('./services/feed')
const admin = require('./services/admin')
const alerts = require('./services/alerts')
const { createLimiters } = require('./ratelimit')
const { securityHeaders, clientIp, httpErrorHandler, hideInternalErrors } = require('./security')
const { health } = require('./health')

/**
 * Build the DSSM application.
 * @param {object} options
 * @param {import('knex').Knex} options.knex
 * @param {string} options.secret  signs sign-in tokens
 * @param {boolean} [options.trustProxy]  trust X-Forwarded-For/-Proto from a reverse proxy
 * @param {object} [options.limits]  overrides for src/ratelimit.js DEFAULT_LIMITS
 * @param {string} [options.publicDir]
 */
function createApp ({
  knex, secret, trustProxy = false, limits, publicDir = path.join(__dirname, '..', 'public')
}) {
  const app = koa(feathers())
  app.proxy = trustProxy
  app.set('knex', knex)
  app.set('secret', secret)
  app.set('limiters', createLimiters(limits))

  app.use(httpErrorHandler())
  app.use(securityHeaders())
  app.use(health(knex))
  app.use(serveStatic(publicDir))
  app.use(clientIp())
  app.use(parseAuthentication())
  app.use(bodyParser({ jsonLimit: '512kb' }))
  app.configure(rest())

  // users must exist before authentication, which uses it as its entity service.
  app.configure(users)
  app.configure(authentication)
  app.configure(site)
  app.configure(connections)
  app.configure(statements)
  app.configure(feed)
  app.configure(admin)
  app.configure(alerts)

  app.hooks({ error: { all: [hideInternalErrors] } })
  return app
}

module.exports = { createApp }
