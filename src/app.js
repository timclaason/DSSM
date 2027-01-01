const path = require('path')
const { feathers } = require('@feathersjs/feathers')
const {
  koa, rest, bodyParser, errorHandler, parseAuthentication, serveStatic
} = require('@feathersjs/koa')

const authentication = require('./authentication')
const users = require('./services/users')
const site = require('./services/site')
const connections = require('./services/connections')
const statements = require('./services/statements')
const feed = require('./services/feed')
const admin = require('./services/admin')

/**
 * Build the DSSM application.
 * @param {{ knex: import('knex').Knex, secret: string, publicDir?: string }} options
 */
function createApp ({ knex, secret, publicDir = path.join(__dirname, '..', 'public') }) {
  const app = koa(feathers())
  app.set('knex', knex)
  app.set('secret', secret)

  app.use(errorHandler())
  app.use(serveStatic(publicDir))
  app.use(parseAuthentication())
  app.use(bodyParser())
  app.configure(rest())

  // users must exist before authentication, which uses it as its entity service.
  app.configure(users)
  app.configure(authentication)
  app.configure(site)
  app.configure(connections)
  app.configure(statements)
  app.configure(feed)
  app.configure(admin)

  app.hooks({
    error: {
      all: [context => {
        if (!context.error.code || context.error.code >= 500) console.error(context.error)
      }]
    }
  })
  return app
}

module.exports = { createApp }
