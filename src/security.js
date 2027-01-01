// HTTP-level protections: security headers, the client IP for rate limiting,
// and keeping internal error details out of responses.

const { authenticate } = require('@feathersjs/authentication')
const { FeathersError, Forbidden, GeneralError, NotFound, BadRequest, errors } = require('@feathersjs/errors')

const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "script-src 'self'",
  // The frontend sets a few inline style attributes.
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'"
].join('; ')

/** Koa middleware that adds security headers to every response. */
const securityHeaders = () => async (ctx, next) => {
  ctx.set({
    'Content-Security-Policy': CONTENT_SECURITY_POLICY,
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'same-origin',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), interest-cohort=()',
    'Cross-Origin-Opener-Policy': 'same-origin'
  })
  // Only meaningful over HTTPS; behind a proxy this needs DSSM_TRUST_PROXY.
  if (ctx.secure) ctx.set('Strict-Transport-Security', 'max-age=31536000; includeSubDomains')
  await next()
}

/** Koa middleware that hands the client IP to services as params.ip. */
const clientIp = () => async (ctx, next) => {
  ctx.feathers = { ...ctx.feathers, ip: ctx.ip }
  await next()
}

/**
 * Koa error handler (replaces @feathersjs/koa's, which answers every non-Feathers
 * error with a 500 and its raw message). Client errors from middleware, such as
 * an oversized body, keep their status; anything unexpected is logged and hidden.
 */
const httpErrorHandler = () => async (ctx, next) => {
  try {
    await next()
    if (ctx.body === undefined) throw new NotFound(`Path ${ctx.path} not found`)
  } catch (error) {
    let out = error
    if (!(error instanceof FeathersError)) {
      const status = error.status || error.statusCode
      if (status >= 400 && status < 500) {
        const message = error.expose ? error.message : 'Bad request.'
        out = errors[status] ? new errors[status](message) : new BadRequest(message)
        if (!errors[status]) out.code = status
      } else {
        console.error(error)
        out = new GeneralError('Something went wrong on the server.')
      }
    }
    ctx.status = out.code
    ctx.body = out.toJSON()
  }
}

/** App error hook: log unexpected errors in full, but answer with a generic message. */
const hideInternalErrors = context => {
  const error = context.error
  if (error.code && error.code < 500) return
  console.error(error)
  if (context.params.provider) {
    context.error = new GeneralError('Something went wrong on the server.')
  }
}

/** After an admin password reset, the person may only view and fix their own account. */
const enforcePasswordChange = context => {
  const { provider, user } = context.params
  if (!provider || !user || !user.MustChangePassword) return
  const ownAccount = context.path === 'users' && ['get', 'patch'].includes(context.method) &&
    Number(context.id) === user.SystemUserId
  if (!ownAccount) throw new Forbidden('Choose a new password before continuing.')
}

/** Use in place of authenticate('jwt') on every service that needs a signed-in user. */
const requireAuth = [authenticate('jwt'), enforcePasswordChange]

module.exports = {
  securityHeaders, clientIp, httpErrorHandler, hideInternalErrors, requireAuth, CONTENT_SECURITY_POLICY
}
