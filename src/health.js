// GET /health for Docker, systemd watchdogs, uptime monitors and load balancers.
// 200 { status: "ok" } when the server can reach its database, 503 otherwise.
// Needs no sign-in and reveals nothing about the site.

const health = knex => async (ctx, next) => {
  if (ctx.path !== '/health' || !['GET', 'HEAD'].includes(ctx.method)) return next()
  ctx.set('Cache-Control', 'no-store')
  try {
    await knex.raw('select 1')
    ctx.body = { status: 'ok' }
  } catch (error) {
    console.error('Health check failed:', error)
    ctx.status = 503
    ctx.body = { status: 'unavailable' }
  }
}

module.exports = { health }
